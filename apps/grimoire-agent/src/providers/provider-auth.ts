import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  providerLoginSchema,
  providerLoginInputSchema,
  type ProviderLogin,
} from "@grimoire/core";
import { PolicyError } from "../execution/policy-error.js";

const PROVIDER = "openai-codex";
type LoginSession = {
  state: ProviderLogin;
  controller: AbortController;
  answer?: { id: string; resolve: (value: string) => void };
  task?: Promise<void>;
};

/** Pi owns OAuth, persistence, token refresh, and credential locking. */
export class ProviderAuthService {
  private initialized?: Promise<ModelRuntime>;
  private login?: LoginSession;
  private signingOut = false;
  constructor(
    private readonly authPath: string,
    private readonly createRuntime = ModelRuntime.create,
  ) {}
  runtime() {
    return (this.initialized ??= this.createRuntime({
      authPath: this.authPath,
      modelsPath: null,
      refreshOnCreate: false,
    }));
  }
  async status() {
    const credentials = await (await this.runtime()).listCredentials();
    return {
      authenticated: credentials.some(
        (entry) => entry.providerId === PROVIDER && entry.type === "oauth",
      ),
    };
  }
  async start(method: "browser" | "device_code") {
    const runtime = await this.runtime();
    if (this.signingOut || this.login?.state.status === "pending")
      throw new PolicyError("A login change is already in progress.");
    const session: LoginSession = {
      state: { id: randomUUID(), status: "pending" },
      controller: new AbortController(),
    };
    this.login = session;
    const timeout = setTimeout(() => session.controller.abort(), 15 * 60_000);
    timeout.unref();
    session.task = runtime
      .login(
        PROVIDER,
        "oauth",
        {
          signal: session.controller.signal,
          notify: (event) => {
            if (session.controller.signal.aborted) return;
            if (event.type === "auth_url") session.state.url = event.url;
            if (event.type === "device_code") {
              session.state.url = event.verificationUri;
              session.state.deviceCode = event.userCode;
            }
          },
          prompt: async (prompt) => {
            if (prompt.type === "select") {
              if (!prompt.options.some((option) => option.id === method))
                throw new Error("Unsupported login method.");
              return method;
            }
            if (prompt.type !== "manual_code")
              throw new Error("Unsupported login prompt.");
            const signal = prompt.signal
              ? AbortSignal.any([session.controller.signal, prompt.signal])
              : session.controller.signal;
            signal.throwIfAborted();
            const id = randomUUID();
            session.state.promptId = id;
            try {
              return await new Promise<string>((resolve, reject) => {
                const abort = () => {
                  cleanup();
                  reject(new Error("Login cancelled."));
                };
                const cleanup = () =>
                  signal.removeEventListener("abort", abort);
                session.answer = {
                  id,
                  resolve: (value) => {
                    cleanup();
                    resolve(value);
                  },
                };
                signal.addEventListener("abort", abort, { once: true });
              });
            } finally {
              if (session.answer?.id === id) session.answer = undefined;
              if (session.state.promptId === id) delete session.state.promptId;
            }
          },
        },
        { agentName: "Grimoire" },
      )
      .then(() => {
        session.state.status = "complete";
      })
      .catch(() => {
        // OAuth errors may contain tokens or callback URLs. Expose only a safe status.
        session.state.status = session.controller.signal.aborted
          ? "cancelled"
          : "failed";
      })
      .finally(() => {
        clearTimeout(timeout);
        delete session.state.url;
        delete session.state.deviceCode;
        delete session.state.promptId;
        session.answer = undefined;
      });
    return { ...session.state };
  }
  snapshot(id: string) {
    if (this.login?.state.id !== id) throw new PolicyError("Login not found.");
    return { ...this.login.state };
  }
  input(id: string, promptId: string, value: string) {
    this.snapshot(id);
    const session = this.login!;
    if (session.state.status !== "pending" || session.answer?.id !== promptId)
      throw new PolicyError("This login prompt has expired.");
    const answer = session.answer;
    session.answer = undefined;
    delete session.state.promptId;
    answer.resolve(value);
  }
  async cancel(id: string) {
    this.snapshot(id);
    this.login!.controller.abort();
    await this.login!.task;
  }
  async logout() {
    if (this.signingOut)
      throw new PolicyError("A login change is already in progress.");
    this.signingOut = true;
    try {
      if (this.login?.state.status === "pending")
        await this.cancel(this.login.state.id);
      await (await this.runtime()).logout(PROVIDER);
    } finally {
      this.signingOut = false;
    }
  }
  async dispose() {
    if (this.login?.state.status === "pending")
      await this.cancel(this.login.state.id);
    if (this.initialized)
      await (await this.initialized).settleCredentialWrites();
  }
}

export function providerAuthRoutes(auth: ProviderAuthService) {
  return new Hono()
    .get("/", async (c) => c.json(await auth.status()))
    .post("/login", async (c) =>
      c.json(
        await auth.start(providerLoginSchema.parse(await c.req.json()).method),
      ),
    )
    .get("/login/:id", (c) => c.json(auth.snapshot(c.req.param("id"))))
    .post("/login/:id/input", async (c) => {
      const { promptId, value } = providerLoginInputSchema.parse(
        await c.req.json(),
      );
      auth.input(c.req.param("id"), promptId, value);
      return c.json({ ok: true });
    })
    .delete("/login/:id", async (c) => {
      await auth.cancel(c.req.param("id"));
      return c.json({ ok: true });
    })
    .delete("/", async (c) => {
      await auth.logout();
      return c.json(await auth.status());
    });
}

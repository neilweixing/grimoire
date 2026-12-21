import type { PiThreadSnapshot } from "@assistant-ui/react-pi";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { StoredProvider } from "../providers/settings.js";
import type {
  SessionMetadataStore,
  SessionTitleState,
} from "./metadata-store.js";
import {
  generateQueryTitle,
  isProvisionalTitle,
  provisionalTitle,
} from "./titles.js";

const MAX_TITLE_ATTEMPTS = 2;
const TITLE_RETRY_DELAY_MS = 60_000;
const canAttemptTitle = (state: SessionTitleState) =>
  state.attempts < MAX_TITLE_ATTEMPTS &&
  (state.attemptedAt === undefined ||
    Date.now() - state.attemptedAt >= TITLE_RETRY_DELAY_MS);

export type TitleCoordinatorDeps = {
  metadata: SessionMetadataStore;
  providerFor: (
    providerId?: string,
    model?: string,
  ) => StoredProvider | undefined;
  renameThread: (id: string, title: string) => Promise<void>;
  getThread: (id: string) => Promise<PiThreadSnapshot>;
  authRuntime: () => ModelRuntime | undefined;
  signal: AbortSignal;
  isClosed: () => boolean;
  onTitleChanged?: () => void;
};

/** Serialize title metadata writes and generate titles from the first user query. */
export class TitleCoordinator {
  private readonly titleTasks = new Map<string, Promise<string | null>>();
  private readonly titleWrites = new Map<string, Promise<unknown>>();
  private readonly firstQueries = new Map<string, string>();
  constructor(private readonly deps: TitleCoordinatorDeps) {}

  rememberFirstInput(threadId: string, content: string) {
    const text = content.trim();
    if (!text || this.firstQueries.has(threadId)) return;
    this.firstQueries.set(threadId, content);
  }

  firstInput(threadId: string) {
    return this.firstQueries.get(threadId);
  }

  forget(threadId: string) {
    this.firstQueries.delete(threadId);
  }

  async write<T>(id: string, action: () => Promise<T>): Promise<T> {
    const previous = this.titleWrites.get(id) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(action);
    this.titleWrites.set(id, task);
    try {
      return await task;
    } finally {
      if (this.titleWrites.get(id) === task) this.titleWrites.delete(id);
    }
  }

  private titleState(
    id: string,
    title: string,
    query: string,
  ): SessionTitleState {
    const saved = this.deps.metadata.titleState(id);
    if (saved?.title === title) return saved;
    // Infer ownership only for legacy sessions or changes outside the title API.
    return {
      ...saved,
      title,
      source: saved || !isProvisionalTitle(title, query) ? "custom" : "default",
      revision: (saved?.revision ?? -1) + 1,
      attempts: saved?.attempts ?? 0,
    };
  }

  async rename(id: string, title: string) {
    return this.write(id, async () => {
      await this.deps.getThread(id);
      const previous = this.deps.metadata.titleState(id);
      this.deps.metadata.recordTitle(id, {
        ...previous,
        title,
        source: "custom",
        revision: (previous?.revision ?? 0) + 1,
        attempts: previous?.attempts ?? 0,
      });
      await this.deps.renameThread(id, title);
      this.deps.onTitleChanged?.();
    });
  }

  async generate(id: string): Promise<string | null> {
    const snapshot = await this.deps.getThread(id);
    const query = firstUserText(snapshot) || this.firstQueries.get(id) || "";
    if (!query) {
      // A title request can arrive before the send captures the query. Give
      // the input path one turn instead of re-reading the transcript in a loop.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const retry = await this.deps.getThread(id);
      const retryText = firstUserText(retry) || this.firstQueries.get(id) || "";
      if (!retryText) return null;
      return this.generateFromQuery(id, retry, retryText);
    }
    return this.generateFromQuery(id, snapshot, query);
  }

  private async generateFromQuery(
    id: string,
    snapshot: PiThreadSnapshot,
    query: string,
  ): Promise<string | null> {
    const fallback = provisionalTitle(query);
    const pending = this.titleTasks.get(id);
    if (pending) return pending;
    const state = this.titleState(
      id,
      snapshot.metadata.title || fallback,
      query,
    );
    if (state.source !== "default" || !canAttemptTitle(state))
      return state.title;
    const task = (async () => {
      const attempt = await this.write(id, async () => {
        const current = await this.deps.getThread(id);
        const state = this.titleState(
          id,
          current.metadata.title || fallback,
          query,
        );
        this.deps.metadata.recordTitle(id, state);
        if (
          this.deps.isClosed() ||
          state.source !== "default" ||
          !canAttemptTitle(state)
        )
          return { state, start: false };
        const next = {
          ...state,
          attempts: state.attempts + 1,
          attemptedAt: Date.now(),
        };
        this.deps.metadata.recordTitle(id, next);
        return { state: next, start: true };
      });
      if (!attempt.start) return attempt.state.title;
      const result = await generateQueryTitle(
        this.deps.providerFor(
          snapshot.metadata.config?.provider,
          snapshot.metadata.config?.modelId,
        ),
        query,
        this.deps.signal,
        this.deps.authRuntime(),
      );
      if (this.deps.isClosed()) return fallback;
      try {
        return await this.write(id, async () => {
          const current = await this.deps.getThread(id);
          const state = this.titleState(
            id,
            current.metadata.title || fallback,
            query,
          );
          const { title, ...lastAttempt } = result;
          if (
            state.source !== "default" ||
            state.revision !== attempt.state.revision ||
            state.title !== attempt.state.title ||
            result.outcome !== "generated"
          ) {
            this.deps.metadata.recordTitle(id, { ...state, lastAttempt });
            return state.title;
          }
          await this.deps.renameThread(id, title);
          this.deps.metadata.recordTitle(id, {
            ...state,
            title,
            source: "generated",
            revision: state.revision + 1,
            lastAttempt,
          });
          this.deps.onTitleChanged?.();
          return title;
        });
      } catch {
        // A deleted chat must not be recreated by a late title response.
        return fallback;
      }
    })();
    this.titleTasks.set(id, task);
    try {
      return await task;
    } finally {
      this.titleTasks.delete(id);
    }
  }
}

function firstUserText(snapshot: PiThreadSnapshot) {
  const first = snapshot.messages.find((message) => message.role === "user");
  const content = first && "content" in first ? first.content : undefined;
  return typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(" ")
      : "";
}

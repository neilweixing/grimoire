import type {
  MainToUtilityMessage,
  UtilityToMainMessage,
} from "@grimoire/core";

export type UtilityParentPort = {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: any }) => void): void;
};

type PendingRequest<T> = {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  cleanup?: () => void;
};

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Typed request/response client over an Electron utilityProcess parent port. */
export class UtilityRpcClient {
  private nextRequest = 0;
  private readonly pending = new Map<
    string,
    Map<number, PendingRequest<unknown>>
  >();
  private readonly subscribers = new Set<
    (
      message: MainToUtilityMessage | UtilityToMainMessage,
    ) => void | Promise<void>
  >();

  constructor(
    private readonly parent: UtilityParentPort,
    private readonly onMessage?: (message: MainToUtilityMessage) => void,
  ) {
    parent.on("message", ({ data }) => this.receive(data));
  }

  send(message: UtilityToMainMessage) {
    this.parent.postMessage(message);
  }

  subscribe(
    listener: (
      message: MainToUtilityMessage | UtilityToMainMessage,
    ) => void | Promise<void>,
  ) {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  request<T>(
    kind: string,
    payload: Record<string, unknown>,
    options: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<T> {
    const id = ++this.nextRequest;
    const message = { ...payload, id } as unknown as UtilityToMainMessage;
    return new Promise<T>((resolve, reject) => {
      const requests = this.pending.get(kind) ?? new Map();
      this.pending.set(kind, requests);
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const settle = (callback: () => void) => {
        if (timeout !== undefined) clearTimeout(timeout);
        options.signal?.removeEventListener("abort", cancel);
        requests.delete(id);
        if (!requests.size) this.pending.delete(kind);
        callback();
      };
      const entry: PendingRequest<unknown> = {
        resolve: (value) => settle(() => resolve(value as T)),
        reject: (error) => settle(() => reject(error)),
      };
      const cancel = () => {
        if (kind === "browser-request")
          this.parent.postMessage({ type: "browser-cancel", id });
        entry.reject(new Error("Request cancelled."));
      };
      // timeoutMs <= 0 means wait indefinitely (for example the native folder picker).
      if (options.timeoutMs > 0)
        timeout = setTimeout(() => {
          if (kind === "browser-request")
            this.parent.postMessage({ type: "browser-cancel", id });
          entry.reject(
            new Error(`${kind} timed out after ${options.timeoutMs}ms.`),
          );
        }, options.timeoutMs);
      options.signal?.addEventListener("abort", cancel, { once: true });
      if (options.signal?.aborted) {
        cancel();
        return;
      }
      requests.set(id, entry);
      this.parent.postMessage(message);
    });
  }

  private receive(message: MainToUtilityMessage | UtilityToMainMessage) {
    if (message.type === "shutdown") {
      this.rejectAll("The desktop Agent is shutting down.");
    } else if (message.type === "preferences-result")
      this.settle("preferences-change", message.id, message.error, undefined);
    else if (message.type === "browser-result") {
      // browser-data-clear and browser-request share the browser-result reply
      // shape; the first matching pending kind owns the response.
      this.settle("browser-data-clear", message.id, message.error, undefined);
      this.settle("browser-request", message.id, message.error, message.result);
    } else if (message.type === "folder-result") {
      if (
        !this.settle(
          "select-folders",
          message.id,
          undefined,
          message.paths ?? (message.path ? [message.path] : []),
        )
      )
        this.settle("select-folder", message.id, undefined, message.path);
    } else if (message.type === "secrets-result")
      this.settle("secrets", message.id, message.error, message.value);
    this.onMessage?.(message as MainToUtilityMessage);
    for (const subscriber of [...this.subscribers]) void subscriber(message);
  }

  private settle(
    kind: string,
    id: number,
    error: string | undefined,
    result: unknown,
  ): boolean {
    let request = this.pending.get(kind)?.get(id);
    if (!request && kind === "secrets") {
      // Secrets replies are correlated by id only; locate the owning request.
      for (const requests of this.pending.values()) {
        const match = requests.get(id);
        if (match) {
          request = match;
          break;
        }
      }
    }
    if (!request) return false;
    if (error) request.reject(new Error(error));
    else request.resolve(result);
    return true;
  }

  rejectAll(reason: string) {
    for (const requests of this.pending.values())
      for (const request of requests.values())
        request.reject(new Error(reason));
    this.pending.clear();
  }

  /** Collect errors without throwing while the caller decides how to surface them. */
  static errorOf(error: unknown) {
    return errorMessage(error);
  }
}

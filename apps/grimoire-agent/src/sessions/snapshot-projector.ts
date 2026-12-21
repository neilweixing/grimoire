import type { PiThreadSnapshot } from "@assistant-ui/react-pi";

export type ProjectionState = {
  archived: boolean;
  cancelled?: boolean;
  retryPending?: boolean;
  retryError?: string;
  retainedError?: string;
  settling?: Set<() => void>;
  offset: number;
  sequence: number;
};

/**
 * Normalize native snapshot errors and cancellation state. Kept pure so the
 * supervisor's state machine and tests share one projection.
 */
export function projectSnapshot(
  state: ProjectionState,
  snapshot: PiThreadSnapshot,
): { snapshot: PiThreadSnapshot; terminalError?: string; seq?: number } {
  const lastAssistant = [...snapshot.messages]
    .reverse()
    .find((message) => message.role === "assistant");
  const assistantError =
    lastAssistant &&
    "stopReason" in lastAssistant &&
    lastAssistant.stopReason === "error" &&
    "errorMessage" in lastAssistant
      ? String(lastAssistant.errorMessage)
      : undefined;
  // The transport may retain a failed attempt after Pi has recovered it.
  const recoveredError =
    snapshot.lastError &&
    snapshot.lastError === state.retryError &&
    !assistantError;
  const terminalError =
    !state.cancelled &&
    !state.retryPending &&
    !state.settling &&
    snapshot.metadata.status !== "running"
      ? (assistantError ?? state.retainedError)
      : undefined;
  const cancelledRetry =
    state.cancelled &&
    snapshot.lastError &&
    snapshot.lastError === state.retryError;
  const cancelledError =
    cancelledRetry ||
    (state.cancelled &&
      lastAssistant &&
      "stopReason" in lastAssistant &&
      lastAssistant.stopReason === "aborted" &&
      (snapshot.lastError === "Request aborted" ||
        ("errorMessage" in lastAssistant &&
          snapshot.lastError === lastAssistant.errorMessage)));
  const seq =
    snapshot.seq === undefined ? undefined : state.offset + snapshot.seq;
  if (seq !== undefined) state.sequence = Math.max(state.sequence, seq);
  const projected: PiThreadSnapshot = {
    ...snapshot,
    ...(cancelledError || recoveredError || state.retryPending
      ? { lastError: undefined }
      : terminalError
        ? { lastError: terminalError }
        : {}),
    ...(seq === undefined ? {} : { seq }),
    metadata: {
      ...snapshot.metadata,
      ...(state.retryPending
        ? { status: "running" as const }
        : cancelledError || recoveredError
          ? {
              status:
                snapshot.metadata.status === "running"
                  ? ("running" as const)
                  : ("idle" as const),
            }
          : terminalError
            ? { status: "failed" as const }
            : {}),
      archived: state.archived,
    },
  };
  return { snapshot: projected, terminalError, seq };
}

/** Extract the terminal assistant error message from a transcript snapshot. */
export function assistantTerminalError(snapshot: PiThreadSnapshot) {
  const lastAssistant = [...snapshot.messages]
    .reverse()
    .find((message) => message.role === "assistant");
  return lastAssistant &&
    "stopReason" in lastAssistant &&
    lastAssistant.stopReason === "error" &&
    "errorMessage" in lastAssistant
    ? String(lastAssistant.errorMessage)
    : undefined;
}

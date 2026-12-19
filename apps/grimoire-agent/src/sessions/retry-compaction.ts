import {
  calculateContextTokens,
  estimateTokens,
  sessionEntryToContextMessages,
  shouldCompact,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";

export function guardRetryCompaction(pi: ExtensionAPI) {
  pi.on("session_before_compact", (event, { model }) => {
    if (
      event.reason !== "threshold" ||
      event.willRetry ||
      event.signal.aborted ||
      !model
    )
      return;
    const { settings, tokensBefore } = event.preparation;
    const { contextWindow } = model;
    if (!shouldCompact(tokensBefore, contextWindow, settings)) return;

    // Pi can discard measured usage after a context edit and recount old thinking.
    // Only an immediately omitted empty failure leaves the measured prefix intact.
    const entries = event.branchEntries;
    let omitted = false;
    let tail = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (
        entry.type === "compaction" ||
        entry.type === "model_change" ||
        entry.type === "branch_summary"
      )
        return;
      if (entry.type === "context_edit") {
        const target = entries[--i];
        if (
          entry.replacement !== null ||
          target?.type !== "message" ||
          target.id !== entry.targetId
        )
          return;
        const failure = target.message;
        if (
          failure.role !== "assistant" ||
          failure.stopReason !== "error" ||
          failure.provider !== model.provider ||
          failure.model !== model.id ||
          failure.content.length ||
          calculateContextTokens(failure.usage) !== 0
        )
          return;
        omitted = true;
        continue;
      }
      if (entry.type === "message" && entry.message.role === "assistant") {
        const message = entry.message;
        if (message.provider !== model.provider || message.model !== model.id)
          return;
        if (message.stopReason !== "aborted") {
          if (
            !omitted ||
            (message.stopReason !== "stop" && message.stopReason !== "toolUse")
          )
            return;
          // Some providers report only completion tokens in totalTokens.
          const { input, output, cacheRead, cacheWrite } = message.usage;
          const promptTokens = input + cacheRead + cacheWrite;
          const measured = calculateContextTokens(message.usage);
          if (
            promptTokens > 0 &&
            output >= 0 &&
            measured >= promptTokens + output &&
            Number.isFinite(measured + tail) &&
            !shouldCompact(measured + tail, contextWindow, settings)
          )
            return { cancel: true };
          return;
        }
      }
      for (const message of sessionEntryToContextMessages(entry))
        tail += estimateTokens(message);
    }
  });
}

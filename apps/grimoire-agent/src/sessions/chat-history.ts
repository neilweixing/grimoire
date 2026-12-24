import type { PiThreadSnapshot } from "@assistant-ui/react-pi";
import { SessionManager } from "@earendil-works/pi-coding-agent";

// Expand only the transport snapshot. Pi keeps its compacted model context.
export function chatHistory(snapshot: PiThreadSnapshot): PiThreadSnapshot {
  const { sessionFile, id } = snapshot.metadata;
  // Pi can put a system checkpoint before the compaction summary.
  const summaryIndex = snapshot.messages.findIndex(
    (message) => message.role !== "system",
  );
  const summary = snapshot.messages[summaryIndex];
  if (!sessionFile || summary?.role !== "compactionSummary") return snapshot;

  const session = SessionManager.open(sessionFile);
  if (session.getSessionId() !== id) return snapshot;
  const branch = session.getBranch();
  const compact = [...branch]
    .reverse()
    .find(
      (entry) =>
        entry.type === "compaction" &&
        Date.parse(entry.timestamp) === summary.timestamp &&
        entry.summary === summary.summary,
    );
  if (compact?.type !== "compaction") return snapshot;
  const boundary = branch.findIndex(
    (entry) => entry.id === compact.firstKeptEntryId,
  );
  if (boundary < 0) return snapshot;

  // Keep the live tail, including any in-flight messages absent from disk.
  const earlier = branch
    .slice(0, boundary)
    .flatMap((entry) =>
      entry.type === "message" &&
      ["user", "assistant", "toolResult"].includes(entry.message.role)
        ? [entry.message]
        : [],
    );
  return {
    ...snapshot,
    messages: [
      ...snapshot.messages.slice(0, summaryIndex),
      ...(earlier as unknown as PiThreadSnapshot["messages"]),
      ...snapshot.messages.slice(summaryIndex + 1),
    ],
  };
}

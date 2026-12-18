import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { PiThreadSnapshot } from "@assistant-ui/react-pi";
import { expect, it } from "vitest";
import { chatHistory } from "./chat-history.js";

it("restores only the active branch across compactions without changing model context", () => {
  const dir = mkdtempSync(join(tmpdir(), "grimoire-history-"));
  try {
    const session = SessionManager.create(dir, dir);
    const add = (content: string) =>
      session.appendMessage({ role: "user", content, timestamp: Date.now() });
    const first = add("first");
    add("discarded");
    session.branch(first);
    const second = add("second");
    session.appendCompaction("first summary", second, 100);
    const third = add("third");
    session.appendCompaction("next summary", third, 200);
    add("fourth");
    const snapshot = {
      metadata: {
        id: session.getSessionId(),
        sessionFile: session.getSessionFile(),
        status: "idle",
      },
      messages: session.buildSessionContext().messages,
    } as unknown as PiThreadSnapshot;
    snapshot.messages.push({
      role: "user",
      content: "live",
      timestamp: Date.now(),
    });
    const result = chatHistory(snapshot);
    expect(result.messages.map((m) => "content" in m && m.content)).toEqual([
      "first",
      "second",
      "third",
      "fourth",
      "live",
    ]);
    expect(snapshot.messages[0]?.role).toBe("compactionSummary");
    expect(session.buildSessionContext().messages).toHaveLength(3);
    expect(chatHistory(result)).toBe(result);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SessionMetadataStore } from "../apps/grimoire-agent/src/sessions/metadata-store";

it.each([true, false])(
  "reads legacy title metadata with generated=%s",
  (generated) => {
    const directory = mkdtempSync(join(tmpdir(), "grimoire-title-metadata-"));
    try {
      mkdirSync(join(directory, "titles"));
      writeFileSync(
        join(directory, "titles", "session.json"),
        JSON.stringify({ title: "Original title", generated }),
      );
      const store = new SessionMetadataStore(directory);
      expect(store.titleState("session")).toEqual({
        title: "Original title",
        source: generated ? "generated" : "default",
        attempts: 0,
        revision: 0,
      });
      expect(store.titleState("missing")).toBeUndefined();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

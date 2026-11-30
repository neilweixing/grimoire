import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RunMetrics } from "@grimoire/core";
import type { TitleDiagnostics } from "./titles.js";

export type SessionTitleState = {
  title: string;
  source: "default" | "generated" | "custom";
  revision: number;
  attempts: number;
  attemptedAt?: number;
  lastAttempt?: TitleDiagnostics;
};

/** Application metadata stored beside native Pi transcripts. */
export class SessionMetadataStore {
  private readonly metrics = new Map<string, RunMetrics[]>();

  constructor(private readonly dataDir: string) {
    for (const directory of ["metrics", "imports", "titles"])
      mkdirSync(join(dataDir, directory), { recursive: true, mode: 0o700 });
  }

  runs(id: string): RunMetrics[] {
    let saved = this.metrics.get(id);
    if (!saved) {
      try {
        saved = JSON.parse(
          readFileSync(join(this.dataDir, "metrics", `${id}.json`), "utf8"),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        saved = [];
      }
      this.metrics.set(id, saved!);
    }
    return saved!;
  }

  appendRun(id: string, run: RunMetrics) {
    const metrics = [...this.runs(id), run];
    this.metrics.set(id, metrics);
    writeFileSync(
      join(this.dataDir, "metrics", `${id}.json`),
      JSON.stringify(metrics),
      { mode: 0o600 },
    );
  }

  importedId(id: string): string | undefined {
    try {
      return JSON.parse(
        readFileSync(join(this.dataDir, "imports", `${id}.json`), "utf8"),
      ).id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  }

  recordImport(originalId: string, id: string) {
    writeFileSync(
      join(this.dataDir, "imports", `${originalId}.json`),
      JSON.stringify({ id }),
      { mode: 0o600 },
    );
  }

  titleState(id: string): SessionTitleState | undefined {
    const path = join(this.dataDir, "titles", `${id}.json`);
    if (!existsSync(path)) return undefined;
    const saved = JSON.parse(readFileSync(path, "utf8"));
    // Earlier versions stored only a title and a generated flag.
    return {
      title: saved.title,
      source: saved.source ?? (saved.generated ? "generated" : "default"),
      revision: saved.revision ?? 0,
      attempts: saved.attempts ?? 0,
      ...(saved.attemptedAt !== undefined
        ? { attemptedAt: saved.attemptedAt }
        : {}),
      ...(saved.lastAttempt ? { lastAttempt: saved.lastAttempt } : {}),
    };
  }

  recordTitle(id: string, state: SessionTitleState) {
    const path = join(this.dataDir, "titles", `${id}.json`);
    writeFileSync(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }

  forget(id: string) {
    this.metrics.delete(id);
    for (const directory of ["titles", "metrics"])
      rmSync(join(this.dataDir, directory, `${id}.json`), { force: true });
  }
}

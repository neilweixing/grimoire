import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { JsonFileStore } from "../shared/json-file-store.js";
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
      saved =
        new JsonFileStore<RunMetrics[]>(
          join(this.dataDir, "metrics", `${id}.json`),
        ).read() ?? [];
      this.metrics.set(id, saved);
    }
    return saved;
  }

  appendRun(id: string, run: RunMetrics) {
    const metrics = [...this.runs(id), run];
    this.metrics.set(id, metrics);
    new JsonFileStore<RunMetrics[]>(
      join(this.dataDir, "metrics", `${id}.json`),
    ).write(metrics);
  }

  importedId(id: string): string | undefined {
    return new JsonFileStore<{ id: string }>(
      join(this.dataDir, "imports", `${id}.json`),
    ).read()?.id;
  }

  recordImport(originalId: string, id: string) {
    new JsonFileStore<{ id: string }>(
      join(this.dataDir, "imports", `${originalId}.json`),
    ).write({ id });
  }

  titleState(id: string): SessionTitleState | undefined {
    const path = join(this.dataDir, "titles", `${id}.json`);
    if (!existsSync(path)) return undefined;
    const saved = new JsonFileStore<Record<string, any>>(path).read()!;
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
    new JsonFileStore<SessionTitleState>(path).write(state);
  }

  forget(id: string) {
    this.metrics.delete(id);
    for (const directory of ["titles", "metrics"])
      rmSync(join(this.dataDir, directory, `${id}.json`), { force: true });
  }
}

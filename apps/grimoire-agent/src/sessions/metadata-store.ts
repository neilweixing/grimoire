import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { RunMetrics } from "@grimoire/core";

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

  titleGenerated(id: string): boolean {
    const path = join(this.dataDir, "titles", `${id}.json`);
    return (
      existsSync(path) &&
      JSON.parse(readFileSync(path, "utf8")).generated === true
    );
  }

  recordTitle(id: string, title: string, generated: boolean) {
    writeFileSync(
      join(this.dataDir, "titles", `${id}.json`),
      JSON.stringify({ title, generated }),
      { mode: 0o600 },
    );
  }

  forget(id: string) {
    this.metrics.delete(id);
    for (const directory of ["titles", "metrics"])
      rmSync(join(this.dataDir, directory, `${id}.json`), { force: true });
  }
}

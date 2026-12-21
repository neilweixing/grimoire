import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

/** Atomically write JSON through a uniquely named temporary file. */
export function writeJsonFile(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = join(dirname(path), `.${baseName(path)}-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function baseName(path: string) {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index === -1 ? path : path.slice(index + 1);
}

export function readJsonFile<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Single-writer JSON file with serialized updates. Async mutations queue per
 * file so two concurrent writers never persist from stale snapshots.
 */
export class JsonFileStore<T> {
  private cache?: T;
  private loaded = false;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(readonly path: string) {}

  read(): T | undefined {
    if (!this.loaded) {
      this.cache = readJsonFile<T>(this.path);
      this.loaded = true;
    }
    return this.cache;
  }

  write(value: T) {
    writeJsonFile(this.path, value);
    this.cache = value;
    this.loaded = true;
    return value;
  }

  /** Serialize asynchronous read-modify-write cycles per file. */
  update(mutator: (current: T | undefined) => T | Promise<T>): Promise<T> {
    const task = this.queue
      .catch(() => undefined)
      .then(async () => {
        const next = await mutator(this.read());
        return this.write(next);
      });
    this.queue = task.catch(() => undefined);
    return task;
  }

  /** Serialize a mutation that may decide to skip writing. */
  updateWith(
    mutator: (
      current: T | undefined,
    ) => { value?: T; skip?: boolean } | undefined,
  ): Promise<T | undefined> {
    const task = this.queue
      .catch(() => undefined)
      .then(async () => {
        const outcome = mutator(this.read());
        if (!outcome || outcome.skip) return outcome?.value;
        const value = await Promise.resolve(outcome.value);
        return this.write(value as T);
      });
    this.queue = task.catch(() => undefined);
    return task;
  }

  clearCache() {
    this.loaded = false;
    this.cache = undefined;
  }
}

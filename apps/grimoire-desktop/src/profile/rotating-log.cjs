const {
  appendFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
} = require("node:fs");
const { appendFile, mkdir, rename, rm, stat } = require("node:fs/promises");
const { dirname } = require("node:path");

/** Buffered rotating log file with async writes and a synchronous exit flush. */
function createRotatingLog(path, options = {}) {
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 3;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let pending = "";
  let writing = Promise.resolve();
  let scheduled = false;
  let closed = false;

  const rotate = async (incoming) => {
    try {
      const info = await stat(path);
      if (info.size + incoming <= maxBytes) return;
    } catch {
      return;
    }
    await rm(`${path}.${maxFiles}`, { force: true });
    for (let index = maxFiles - 1; index >= 1; index--) {
      const from = `${path}.${index}`;
      try {
        await stat(from);
        await rename(from, `${path}.${index + 1}`);
      } catch {
        // Older rotated files may not exist yet.
      }
    }
    await rename(path, `${path}.1`).catch(() => {});
  };

  const flushSync = () => {
    if (!pending) return;
    const payload = pending;
    pending = "";
    try {
      if (existsSync(path)) {
        const size = statSync(path).size;
        if (size + Buffer.byteLength(payload) > maxBytes) {
          rmSync(`${path}.${maxFiles}`, { force: true });
          for (let index = maxFiles - 1; index >= 1; index--) {
            const from = `${path}.${index}`;
            if (existsSync(from)) renameSync(from, `${path}.${index + 1}`);
          }
          if (existsSync(path)) renameSync(path, `${path}.1`);
        }
      }
      appendFileSync(path, payload, { mode: 0o600 });
    } catch {
      // Logging must never break shutdown.
    }
  };

  const flush = () => {
    if (!pending) return writing;
    const payload = pending;
    pending = "";
    writing = writing
      .then(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await rotate(Buffer.byteLength(payload));
        await appendFile(path, payload, { mode: 0o600 });
      })
      .catch(() => undefined);
    return writing;
  };

  const write = (message) => {
    if (closed) return;
    pending += message;
    if (!scheduled) {
      scheduled = true;
      setImmediate(() => {
        scheduled = false;
        flush();
      });
    }
  };

  const onExit = () => flushSync();
  process.once("exit", onExit);

  return {
    write,
    flush,
    flushSync,
    close() {
      flush();
      flushSync();
      closed = true;
      process.removeListener("exit", onExit);
    },
  };
}

module.exports = { createRotatingLog };

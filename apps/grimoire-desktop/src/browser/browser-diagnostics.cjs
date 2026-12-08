const SENSITIVE_QUERY_KEY =
  /(?:^|[_-])(key|sig|code|pwd)$|token|secret|password|passwd|auth|session|cookie|jwt|signature|credential|apikey/i;

function sanitizeDiagnosticUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return "";
  try {
    const url = new URL(rawUrl);
    if (!["http:", "https:"].includes(url.protocol))
      return `${url.protocol}//[redacted]`;
    url.username = "";
    url.password = "";
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        url.searchParams.set(key, "[redacted]");
      }
    }
    return url.href.slice(0, 500);
  } catch {
    return "";
  }
}

function normalizeConsoleLevel(raw) {
  if (typeof raw === "number") {
    if (raw >= 3) return "error";
    if (raw === 2) return "warn";
    if (raw === 1) return "info";
    return "debug";
  }
  const text = String(raw || "log").toLowerCase();
  if (text === "error") return "error";
  if (text === "warning" || text === "warn") return "warn";
  if (text === "info") return "info";
  if (text === "debug" || text === "verbose") return "debug";
  return "log";
}

function createBrowserDiagnostics({ maxConsole = 200, maxNetwork = 200 } = {}) {
  const consoleEntries = [];
  const networkEntries = [];
  const pendingRequests = new Map();
  let nextConsoleId = 1;
  let nextNetworkId = 1;

  const pushBounded = (list, entry, max) => {
    list.push(entry);
    if (list.length > max) list.splice(0, list.length - max);
  };

  return {
    reset() {
      consoleEntries.length = 0;
      networkEntries.length = 0;
      pendingRequests.clear();
    },
    recordConsole({ level, message, line, sourceId, source = "console" }) {
      const normalizedLevel = normalizeConsoleLevel(level);
      const location = sanitizeDiagnosticUrl(sourceId);
      pushBounded(
        consoleEntries,
        {
          id: nextConsoleId++,
          timestamp: Date.now(),
          level: normalizedLevel,
          source,
          message: String(message ?? "").slice(0, 1000),
          ...(location ? { location } : {}),
          ...(typeof line === "number" && Number.isFinite(line) && line > 0
            ? { line }
            : {}),
        },
        maxConsole,
      );
    },
    handleConsoleEvent(
      event,
      legacyLevel,
      legacyMessage,
      legacyLine,
      legacySourceId,
    ) {
      if (event && typeof event === "object" && "message" in event) {
        this.recordConsole({
          level: event.level,
          message: event.message,
          line: event.lineNumber ?? event.line,
          sourceId: event.sourceId,
        });
        return;
      }
      this.recordConsole({
        level: legacyLevel,
        message: legacyMessage,
        line: legacyLine,
        sourceId: legacySourceId,
      });
    },
    recordRequestStart(details) {
      if (!details || details.id === undefined) return;
      pendingRequests.set(details.id, {
        startedAt:
          typeof details.timestamp === "number"
            ? details.timestamp
            : Date.now(),
      });
      if (pendingRequests.size > maxNetwork * 2) {
        const oldestKey = pendingRequests.keys().next().value;
        if (oldestKey !== undefined) pendingRequests.delete(oldestKey);
      }
    },
    recordRequestCompleted(details) {
      if (!details || typeof details.url !== "string") return;
      const started = pendingRequests.get(details.id);
      if (details.id !== undefined) pendingRequests.delete(details.id);
      const status =
        typeof details.statusCode === "number" ? details.statusCode : 0;
      const now =
        typeof details.timestamp === "number" ? details.timestamp : Date.now();
      const durationMs = started
        ? Math.max(0, Math.round(now - started.startedAt))
        : undefined;
      pushBounded(
        networkEntries,
        {
          id: nextNetworkId++,
          timestamp: Date.now(),
          method: String(details.method || "GET").toUpperCase(),
          url: sanitizeDiagnosticUrl(details.url),
          resourceType: String(details.resourceType || "other"),
          status,
          ok: status >= 200 && status < 400,
          failed: status >= 400 || status === 0,
          ...(durationMs !== undefined ? { durationMs } : {}),
        },
        maxNetwork,
      );
    },
    recordRequestError(details) {
      if (!details || typeof details.url !== "string") return;
      const started = pendingRequests.get(details.id);
      if (details.id !== undefined) pendingRequests.delete(details.id);
      const now =
        typeof details.timestamp === "number" ? details.timestamp : Date.now();
      const durationMs = started
        ? Math.max(0, Math.round(now - started.startedAt))
        : undefined;
      const error = String(details.error || "ERR_FAILED");
      pushBounded(
        networkEntries,
        {
          id: nextNetworkId++,
          timestamp: Date.now(),
          method: String(details.method || "GET").toUpperCase(),
          url: sanitizeDiagnosticUrl(details.url),
          resourceType: String(details.resourceType || "other"),
          ok: false,
          failed: error !== "net::ERR_ABORTED",
          error,
          ...(durationMs !== undefined ? { durationMs } : {}),
        },
        maxNetwork,
      );
    },
    summary() {
      let consoleErrorCount = 0;
      let consoleWarningCount = 0;
      for (const entry of consoleEntries) {
        if (entry.level === "error") consoleErrorCount++;
        else if (entry.level === "warn") consoleWarningCount++;
      }
      let failedRequestCount = 0;
      for (const entry of networkEntries) {
        if (entry.failed) failedRequestCount++;
      }
      return {
        consoleErrorCount,
        consoleWarningCount,
        failedRequestCount,
      };
    },
    readConsole({ level = "all", limit = 50, clear = false } = {}) {
      const counts = {
        error: 0,
        warn: 0,
        total: consoleEntries.length,
      };
      for (const entry of consoleEntries) {
        if (entry.level === "error") counts.error++;
        else if (entry.level === "warn") counts.warn++;
      }
      const filtered = consoleEntries.filter((entry) => {
        if (level === "error") return entry.level === "error";
        if (level === "warn")
          return entry.level === "error" || entry.level === "warn";
        return true;
      });
      const entries = filtered.slice(-limit);
      if (clear) consoleEntries.length = 0;
      return {
        total: filtered.length,
        counts,
        entries,
      };
    },
    readNetwork({
      onlyFailed = true,
      urlContains,
      limit = 50,
      clear = false,
    } = {}) {
      let failedCount = 0;
      for (const entry of networkEntries) {
        if (entry.failed) failedCount++;
      }
      const filtered = networkEntries.filter((entry) => {
        if (onlyFailed && !entry.failed) return false;
        if (urlContains && !entry.url.includes(urlContains)) return false;
        return true;
      });
      const entries = filtered.slice(-limit);
      if (clear) {
        networkEntries.length = 0;
        pendingRequests.clear();
      }
      return {
        total: filtered.length,
        failedCount,
        entries,
      };
    },
  };
}

module.exports = {
  createBrowserDiagnostics,
  normalizeConsoleLevel,
  sanitizeDiagnosticUrl,
};

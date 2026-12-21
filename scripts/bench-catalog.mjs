// Read-only catalog and memory baseline for architecture refactors.
// Usage: node scripts/bench-catalog.mjs [workspaceCount ...]
import { createRequire } from "node:module";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const requireAgent = createRequire(
  join(root, "apps/grimoire-agent/package.json"),
);
const tsx = await import(requireAgent.resolve("tsx/esm/api"));
const { createApp } = await tsx.tsImport(
  join(root, "apps/grimoire-agent/src/app.ts"),
  import.meta.url,
);
const { SettingsStore } = await tsx.tsImport(
  join(root, "apps/grimoire-agent/src/providers/settings.ts"),
  import.meta.url,
);

const counts = process.argv
  .slice(2)
  .map(Number)
  .filter((n) => n > 0);
const workspaceCounts = counts.length ? counts : [10, 50, 100];
const sampleMs = 10_000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let readCount = 0;
for (const name of ["readdirSync", "readFileSync", "openSync", "statSync"]) {
  const original = fs[name];
  fs[name] = (...args) => {
    readCount++;
    return original(...args);
  };
}
syncBuiltinESMExports();

async function measure(count) {
  const directory = mkdtempSync(join(tmpdir(), `grimoire-bench-${count}-`));
  const settings = new SettingsStore(join(directory, "providers.json"));
  const app = createApp(settings, {
    dataDir: join(directory, "data"),
    globalSkillRoot: join(directory, "global"),
    systemSkillRoot: join(directory, "system"),
  });
  for (let index = 0; index < count; index++) {
    const path = join(directory, `project-${index}`);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "README.md"), `Project ${index}`);
    await app.request("/api/pi/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, name: `Project ${index}` }),
    });
  }
  const workspaces = await app
    .request("/api/pi/workspaces")
    .then((response) => response.json());
  const beforeCatalog = {
    readCount,
    metrics: await app.metrics(),
  };
  const started = performance.now();
  const catalogResponse = await app.request("/api/pi/catalog");
  let catalog;
  if (catalogResponse.status !== 404) {
    catalog = await catalogResponse.json();
  } else {
    // Legacy path: one /api/pi/threads request per registered workspace.
    catalog = await Promise.all(
      workspaces.map(async (workspace) => ({
        workspaceId: workspace.id,
        threads: await app
          .request("/api/pi/threads", {
            headers: { "X-Grimoire-Workspace": workspace.id },
          })
          .then((response) => response.json()),
      })),
    );
  }
  const catalogMs = performance.now() - started;
  const afterCatalog = {
    readCount,
    metrics: await app.metrics(),
  };
  const usageBase = process.memoryUsage();
  let peakRss = usageBase.rss;
  let peakHeap = usageBase.heapUsed;
  const idleReadsStart = readCount;
  const deadline = Date.now() + sampleMs;
  while (Date.now() < deadline) {
    const usage = process.memoryUsage();
    peakRss = Math.max(peakRss, usage.rss);
    peakHeap = Math.max(peakHeap, usage.heapUsed);
    await delay(250);
  }
  const report = {
    workspaces: workspaces.length,
    catalogEndpoint:
      catalogResponse.status === 404 ? "legacy" : "/api/pi/catalog",
    catalogEntries: Array.isArray(catalog)
      ? catalog.reduce(
          (total, entry) => total + (entry.threads?.length ?? 0),
          0,
        )
      : (catalog.threads?.length ?? 0),
    catalogMs: Number(catalogMs.toFixed(2)),
    catalogReads: afterCatalog.readCount - beforeCatalog.readCount,
    initializedServicesAfterCatalog: afterCatalog.metrics.initializedServices,
    initializedServicesAfterIdle: (await app.metrics()).initializedServices,
    totalLiveThreadHosts: afterCatalog.metrics.totalLiveThreadHosts,
    idleReads: readCount - idleReadsStart,
    peakRssMiB: Number((peakRss / 1024 / 1024).toFixed(1)),
    peakHeapMiB: Number((peakHeap / 1024 / 1024).toFixed(1)),
  };
  await app.dispose();
  rmSync(directory, { recursive: true, force: true });
  return report;
}

const reports = [];
for (const count of workspaceCounts) reports.push(await measure(count));
console.log(JSON.stringify({ sampleMs, reports }, null, 2));

import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { piRoutes } from "../sessions/pi-routes.js";
import type { AppContext } from "./shared.js";

export function catalogRoutes(ctx: AppContext) {
  const { workspaces } = ctx;
  const app = new Hono();
  app.route(
    "/api/pi",
    piRoutes((id) => workspaces().service(id), {
      listThreads: (id, input) => workspaces().listThreads(id, input),
      workspacePath: (id) => workspaces().workspacePath(id),
    }),
  );
  app.get("/api/pi/catalog", async (c) =>
    c.json(await workspaces().catalogSnapshot()),
  );
  app.get("/api/pi/catalog/events", async (c) => {
    const hub = workspaces().hub;
    await hub.flush();
    return streamSSE(c, async (stream) => {
      let end!: () => void;
      const closed = new Promise<void>((resolve) => {
        end = resolve;
      });
      let writes = Promise.resolve();
      const unsubscribe = hub.subscribe((event) => {
        writes = writes
          .then(async () => {
            if (!stream.aborted)
              await stream.writeSSE({ data: JSON.stringify(event) });
          })
          .catch(() => end());
      });
      stream.onAbort(end);
      const heartbeat = setInterval(() => {
        writes = writes
          .then(async () => {
            if (!stream.aborted) await stream.write(": ping\n\n");
          })
          .catch(() => end());
      }, 15_000);
      try {
        await closed;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
  });
  return app;
}

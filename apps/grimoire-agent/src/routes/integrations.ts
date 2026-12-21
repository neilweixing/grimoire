import { Hono } from "hono";
import {
  builtinPluginChangeSchema,
  builtinPluginInstallSchema,
} from "@grimoire/core";
import type { AppContext } from "./shared.js";

export function integrationRoutes(ctx: AppContext) {
  const { workspaces } = ctx;
  const app = new Hono();
  app.get("/api/integrations", async (c) =>
    c.json(await workspaces().integrationSnapshot()),
  );
  app.put("/api/integrations", async (c) => {
    const input = await c.req.json();
    return c.json(
      await workspaces().changeIntegrations(() =>
        workspaces().integrations.save(input),
      ),
    );
  });
  app.post("/api/integrations/reload", async (c) =>
    c.json(await workspaces().changeIntegrations(() => {})),
  );
  app.post("/api/plugins/install", async (c) => {
    const { id } = builtinPluginInstallSchema.parse(await c.req.json());
    return c.json(
      await workspaces().changeIntegrations(
        () => workspaces().integrations.plugins.install(id),
        true,
      ),
    );
  });
  app.put("/api/plugins", async (c) => {
    const { id, enabled } = builtinPluginChangeSchema.parse(await c.req.json());
    return c.json(
      await workspaces().changeIntegrations(() =>
        workspaces().integrations.plugins.set(id, enabled),
      ),
    );
  });
  return app;
}

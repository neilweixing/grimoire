import { Hono } from "hono";
import type { UserPreferences } from "@grimoire/core";
import type { AppContext } from "./shared.js";

export type PreferencesRouteOptions = {
  onPreferencesChange?: (preferences: UserPreferences) => Promise<void>;
};

export function preferenceRoutes(
  ctx: AppContext,
  options: PreferencesRouteOptions = {},
) {
  const { preferences } = ctx;
  const app = new Hono();
  app.get("/api/preferences", (c) => c.json(preferences.get()));
  app.put("/api/preferences", async (c) => {
    const next = preferences.update(await c.req.json());
    await options.onPreferencesChange?.(next);
    return c.json(next);
  });
  return app;
}

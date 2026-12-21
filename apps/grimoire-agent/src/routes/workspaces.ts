import { Hono } from "hono";
import { z } from "zod";
import { workspaceGitDiffScopeSchema } from "@grimoire/core";
import { nativeFolderPicker } from "../workspaces/native-folder-picker.js";
import type { AppContext } from "./shared.js";

export type WorkspaceRouteOptions = {
  selectFolder?: typeof nativeFolderPicker.select;
};

export function workspaceRoutes(
  ctx: AppContext,
  options: WorkspaceRouteOptions = {},
) {
  const { workspaces } = ctx;
  const app = new Hono();
  app.get("/api/pi/workspaces", (c) => c.json(workspaces().list()));
  app.get("/api/pi/workspaces/:id/git", async (c) =>
    c.json(await workspaces().git(c.req.param("id"))),
  );
  app.get("/api/pi/workspaces/:id/git/status", async (c) =>
    c.json(await workspaces().gitStatus(c.req.param("id"))),
  );
  app.get("/api/pi/workspaces/:id/git/diff", async (c) => {
    const { path, scope } = z
      .object({
        path: z.string().min(1).max(4096),
        scope: workspaceGitDiffScopeSchema.optional(),
      })
      .parse(c.req.query());
    return c.json(
      await workspaces().gitDiff(c.req.param("id"), path, scope ?? "all"),
    );
  });
  app.post("/api/pi/folders/select", async (c) => {
    const { initialPath } = z
      .object({ initialPath: z.string().max(4096).optional() })
      .strict()
      .parse(await c.req.json());
    return c.json({
      path: await (
        options.selectFolder ??
        nativeFolderPicker.select.bind(nativeFolderPicker)
      )(initialPath, c.req.header("accept-language"), c.req.raw.signal),
    });
  });
  app.patch("/api/pi/workspaces/:id", async (c) => {
    const { name } = z
      .object({ name: z.string().trim().min(1).max(80) })
      .strict()
      .parse(await c.req.json());
    return c.json(workspaces().rename(c.req.param("id"), name));
  });
  app.delete("/api/pi/workspaces/:id", async (c) => {
    await workspaces().remove(c.req.param("id"));
    return c.json({ id: c.req.param("id") });
  });
  app.post("/api/pi/workspaces", async (c) => {
    const { path, name } = z
      .object({
        path: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .parse(await c.req.json());
    return c.json(workspaces().add(path, name), 201);
  });
  app.get("/api/health", (c) =>
    c.json({ status: "ok", name: "grimoire-agent" }),
  );
  return app;
}

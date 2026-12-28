import { Hono } from "hono";
import { z } from "zod";
import { workspaceGitDiffScopeSchema } from "@grimoire/core";
import {
  FileNotFoundError,
  FileTooLargeError,
  UnsupportedPreviewTypeError,
} from "../workspaces/files.js";
import { nativeFolderPicker } from "../workspaces/native-folder-picker.js";
import type { AppContext } from "./shared.js";

export type WorkspaceRouteOptions = {
  selectFolder?: typeof nativeFolderPicker.select;
  selectFolders?: typeof nativeFolderPicker.selectMultiple;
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
    const { path, scope, folder } = z
      .object({
        path: z.string().min(1).max(4096),
        scope: workspaceGitDiffScopeSchema.optional(),
        folder: z.string().min(1).max(4096).optional(),
      })
      .parse(c.req.query());
    return c.json(
      await workspaces().gitDiff(
        c.req.param("id"),
        path,
        scope ?? "all",
        folder,
      ),
    );
  });
  app.get("/api/pi/workspaces/:id/files/tree", async (c) => {
    const { path, folder } = z
      .object({
        path: z.string().max(4096).optional(),
        folder: z.string().min(1).max(4096).optional(),
      })
      .parse(c.req.query());
    try {
      return c.json(
        await workspaces().fileTree(c.req.param("id"), path ?? "", folder),
      );
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });
  app.get("/api/pi/workspaces/:id/files/search", async (c) => {
    const { q, folder } = z
      .object({
        q: z.string().min(1).max(256),
        folder: z.string().min(1).max(4096).optional(),
      })
      .parse(c.req.query());
    return c.json(await workspaces().fileSearch(c.req.param("id"), q, folder));
  });
  app.get("/api/pi/workspaces/:id/files/content", async (c) => {
    const { path, folder } = z
      .object({
        path: z.string().min(1).max(4096),
        folder: z.string().min(1).max(4096).optional(),
      })
      .parse(c.req.query());
    try {
      return c.json(
        await workspaces().fileContent(c.req.param("id"), path, folder),
      );
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });
  app.get("/api/pi/workspaces/:id/files/raw", async (c) => {
    const { path, folder } = z
      .object({
        path: z.string().min(1).max(4096),
        folder: z.string().min(1).max(4096).optional(),
      })
      .parse(c.req.query());
    try {
      const file = await workspaces().fileRaw(c.req.param("id"), path, folder);
      return c.body(file.bytes, 200, {
        "Content-Type": file.mimeType,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      });
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      if (error instanceof FileTooLargeError) {
        return c.json({ error: error.message }, 413);
      }
      if (error instanceof UnsupportedPreviewTypeError) {
        return c.json({ error: error.message }, 415);
      }
      throw error;
    }
  });
  app.post("/api/pi/folders/select", async (c) => {
    const { initialPath, multiple } = z
      .object({
        initialPath: z.string().max(4096).optional(),
        multiple: z.boolean().optional(),
      })
      .strict()
      .parse(await c.req.json());
    const locale = c.req.header("accept-language");
    if (multiple) {
      const paths = options.selectFolders
        ? await options.selectFolders(initialPath, locale, c.req.raw.signal)
        : options.selectFolder
          ? ((path) => (path ? [path] : []))(
              await options.selectFolder(initialPath, locale, c.req.raw.signal),
            )
          : await nativeFolderPicker.selectMultiple(
              initialPath,
              locale,
              c.req.raw.signal,
            );
      return c.json({ paths });
    }
    return c.json({
      path: await (
        options.selectFolder ??
        nativeFolderPicker.select.bind(nativeFolderPicker)
      )(initialPath, locale, c.req.raw.signal),
    });
  });
  app.patch("/api/pi/workspaces/:id", async (c) => {
    const payload = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        additionalPaths: z
          .array(z.string().trim().min(1).max(4096))
          .max(50)
          .optional(),
      })
      .strict()
      .refine(
        (value) =>
          value.name !== undefined || value.additionalPaths !== undefined,
        "At least one field must be provided.",
      )
      .parse(await c.req.json());
    return c.json(workspaces().update(c.req.param("id"), payload));
  });
  app.delete("/api/pi/workspaces/:id", async (c) => {
    await workspaces().remove(c.req.param("id"));
    return c.json({ id: c.req.param("id") });
  });
  app.post("/api/pi/workspaces", async (c) => {
    const { path, name, additionalPaths } = z
      .object({
        path: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(80).optional(),
        additionalPaths: z
          .array(z.string().trim().min(1).max(4096))
          .max(50)
          .optional(),
      })
      .strict()
      .parse(await c.req.json());
    return c.json(workspaces().add(path, name, additionalPaths), 201);
  });
  app.get("/api/health", (c) =>
    c.json({ status: "ok", name: "grimoire-agent" }),
  );
  return app;
}

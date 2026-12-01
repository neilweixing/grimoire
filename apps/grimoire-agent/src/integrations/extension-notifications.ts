import type {
  ExtensionContext,
  LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";

/** Observe notifications through the resource loader's public extension override. */
export function observeExtensionNotifications(
  loaded: LoadExtensionsResult,
  report: (id: string, message: string, type: string) => void,
): LoadExtensionsResult {
  const context = <T>(ctx: T): T => {
    if (
      !ctx ||
      typeof ctx !== "object" ||
      !("ui" in ctx) ||
      !("sessionManager" in ctx)
    )
      return ctx;
    const extensionContext = ctx as T & ExtensionContext;
    const ui = () =>
      new Proxy(extensionContext.ui, {
        get(target, key) {
          if (key !== "notify") return Reflect.get(target, key);
          return (
            message: string,
            type: "info" | "warning" | "error" = "info",
          ) => {
            report(
              extensionContext.sessionManager.getSessionId(),
              message,
              type,
            );
            target.notify(message, type);
          };
        },
      });
    return new Proxy(ctx, {
      get: (target, key) => (key === "ui" ? ui() : Reflect.get(target, key)),
    });
  };
  return {
    ...loaded,
    extensions: loaded.extensions.map((extension) => ({
      ...extension,
      handlers: new Map(
        [...extension.handlers].map(([event, handlers]) => [
          event,
          handlers.map(
            (handler) => (event, ctx) => handler(event, context(ctx)),
          ),
        ]),
      ),
      commands: new Map(
        [...extension.commands].map(([name, command]) => [
          name,
          {
            ...command,
            handler: (args, ctx) => command.handler(args, context(ctx)),
          },
        ]),
      ),
    })),
  };
}

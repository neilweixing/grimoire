import { randomUUID } from "node:crypto";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { cleanupSessionResources } from "@earendil-works/pi-ai/session-resources";

/** Share models and credentials, but own provider resources per native instance. */
export function scopeModelRuntime(runtime: ModelRuntime | undefined) {
  const resourceIds = new Map<string, string>();
  const scope = <T extends { sessionId?: string }>(options: T | undefined) => {
    if (!options?.sessionId) return options;
    let sessionId = resourceIds.get(options.sessionId);
    if (!sessionId) {
      sessionId = randomUUID();
      resourceIds.set(options.sessionId, sessionId);
    }
    return { ...options, sessionId };
  };
  const scoped =
    runtime &&
    new Proxy(runtime, {
      get(target, key) {
        if (key === "streamSimple")
          return ((model, context, options) =>
            target.streamSimple(
              model,
              context,
              scope(options),
            )) satisfies ModelRuntime["streamSimple"];
        if (key === "stream")
          return ((model, context, options) =>
            target.stream(
              model,
              context,
              scope(options),
            )) satisfies ModelRuntime["stream"];
        if (key === "completeSimple")
          return ((model, context, options) =>
            target
              .streamSimple(model, context, scope(options))
              .result()) satisfies ModelRuntime["completeSimple"];
        if (key === "complete")
          return ((model, context, options) =>
            target
              .stream(model, context, scope(options))
              .result()) satisfies ModelRuntime["complete"];
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  return {
    runtime: scoped,
    dispose() {
      // AgentSession.dispose() still cleans its persisted chat ID. Requests use
      // only these private IDs, so a retired instance cannot close a successor.
      const ids = [...resourceIds.values()];
      resourceIds.clear();
      for (const id of ids) cleanupSessionResources(id);
    },
  };
}

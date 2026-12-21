import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { configuredModelIds } from "@grimoire/core";
import {
  modelContextWindow,
  modelThinkingLevels,
  providerRuntime,
} from "../providers/agent.js";
import { selectProviderModel } from "../providers/provider-catalog.js";
import type { SettingsStore } from "../providers/settings.js";

export type ProviderRuntimeSyncState = {
  modelRuntime?: ModelRuntime;
  authRuntime?: ModelRuntime;
  catalogs: Map<string, Set<string>>;
};

/** Register configured providers and their model catalogs with the Pi runtime. */
export function syncProviderRuntime(
  state: ProviderRuntimeSyncState,
  settings: SettingsStore,
) {
  if (!state.modelRuntime) return;
  const providers = settings.publicSettings().providers;
  for (const id of state.catalogs.keys())
    if (!providers.some((provider) => provider.id === id)) {
      state.modelRuntime.unregisterProvider(id);
      state.catalogs.delete(id);
    }
  for (const entry of providers) {
    if (settings.credentialsLocked(entry.id)) {
      if (state.catalogs.has(entry.id)) {
        state.modelRuntime.unregisterProvider(entry.id);
        state.catalogs.delete(entry.id);
      }
      continue;
    }
    const provider = settings.get(entry.id)!;
    const ids = new Set(configuredModelIds(provider));
    state.catalogs.set(entry.id, ids);
    const models = [...ids].map((id) => {
      const selected = selectProviderModel(provider, id);
      const { model } = providerRuntime(
        selected,
        "zh",
        "off",
        undefined,
        state.authRuntime,
      );
      return {
        ...model,
        reasoning: modelThinkingLevels(selected).some(
          (level) => level !== "off",
        ),
        contextWindow: modelContextWindow(selected) ?? model.contextWindow,
      };
    });
    const { model, streamFn } = providerRuntime(
      provider,
      "zh",
      "off",
      undefined,
      state.authRuntime,
    );
    state.modelRuntime.registerProvider(provider.id, {
      api: model.api,
      baseUrl: model.baseUrl,
      apiKey: provider.apiKey || "local",
      models,
      streamSimple: streamFn,
    });
  }
}

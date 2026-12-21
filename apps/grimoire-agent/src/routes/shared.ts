import type { ProviderSettings } from "@grimoire/core";
import type { UserPreferencesStore } from "../preferences/user-preferences.js";
import type { SettingsStore } from "../providers/settings.js";
import type { WorkspaceRegistry } from "../workspaces/workspaces.js";

export type AppContext = {
  settings: SettingsStore;
  preferences: UserPreferencesStore;
  workspaces: () => WorkspaceRegistry;
  publicSettings: () => ProviderSettings;
};

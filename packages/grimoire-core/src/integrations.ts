export type IntegrationConfig = {
  mcp: {
    mcpServers: Record<string, Record<string, unknown>>;
    autoEnableCodemode?: boolean;
  };
  skillPaths: string[];
  disabledSkills: string[];
};
export type IntegrationSnapshot = {
  config: IntegrationConfig;
  skills: {
    name: string;
    description: string;
    filePath: string;
    enabled: boolean;
    modelInvocable: boolean;
  }[];
  diagnostics: { path?: string; message: string }[];
  tools: { name: string; description: string }[];
  packages: { source: string; enabled: boolean }[];
  pendingReloads: number;
};
export type PluginUpdate = {
  source: string;
  displayName: string;
  type: "npm" | "git";
  scope: "user" | "project";
};
export type PluginLookup =
  | { found: false }
  | { found: true; source: string; name: string; version: string };
export type PluginCatalog = {
  packages: {
    name: string;
    description: string;
    version: string;
    url: string;
  }[];
  total: number;
};

import { z } from "zod";

export const builtinPluginIdSchema = z.enum(["memory", "web-access"]);
export const builtinPluginChangeSchema = z
  .object({
    id: builtinPluginIdSchema,
    enabled: z.boolean(),
  })
  .strict();
export const builtinPluginInstallSchema = z
  .object({ id: builtinPluginIdSchema })
  .strict();
export type BuiltinPluginId = z.infer<typeof builtinPluginIdSchema>;
export type BuiltinPlugin = {
  id: BuiltinPluginId;
  version: string;
  enabled: boolean;
  installedVersion: string | null;
  status:
    | "not-installed"
    | "ready"
    | "update-required"
    | "restore-required"
    | "broken";
};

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
  /** Which settings area an issue belongs to, so each tab shows only relevant entries. */
  diagnostics: {
    path?: string;
    message: string;
    source?: "mcp" | "skills" | "plugins";
  }[];
  tools: { name: string; description: string }[];
  plugins: BuiltinPlugin[];
  pendingReloads: number;
};

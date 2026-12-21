import { z } from "zod";

export const thinkingLevelSchema = z.enum([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ThinkingLevel = z.infer<typeof thinkingLevelSchema>;
export const modelCapabilitiesSchema = z.object({
  contextWindow: z.number().int().positive().max(10_000_000).optional(),
  maxTokens: z.number().int().positive().max(10_000_000).optional(),
  input: z
    .array(z.enum(["text", "image"]))
    .min(1)
    .max(2)
    .optional(),
  thinkingLevels: z.array(thinkingLevelSchema).min(1).max(7).optional(),
});
export type ModelCapabilities = z.infer<typeof modelCapabilitiesSchema>;

export const modelNamesSchema = z.record(
  z.string().min(1).max(200),
  z.string().trim().min(1).max(80),
);

export const providerKindSchema = z.enum([
  "openai",
  "anthropic",
  "openai-compatible",
  "native",
]);
export type ProviderKind = z.infer<typeof providerKindSchema>;

export const providerInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    kind: providerKindSchema,
    nativeProvider: z.string().trim().min(1).max(80).optional(),
    model: z.string().trim().min(1).max(200),
    models: z
      .array(z.string().trim().min(1).max(200))
      .min(1)
      .max(200)
      .optional(),
    baseUrl: z
      .union([z.url({ protocol: /^https?$/ }), z.literal("")])
      .optional(),
    apiKey: z.string().trim().max(4096).optional(),
    contextWindow: z.number().int().positive().max(10_000_000).optional(),
    modelOverrides: z
      .record(z.string().min(1).max(200), modelCapabilitiesSchema)
      .optional(),
    modelNames: modelNamesSchema.optional(),
    modelMetadata: z
      .record(z.string().min(1).max(200), modelCapabilitiesSchema)
      .optional(),
  })
  .refine(
    (value) =>
      !value.models ||
      (value.models.includes(value.model) &&
        new Set(value.models).size === value.models.length),
    {
      message:
        "Configured models must be unique and include the default model.",
      path: ["models"],
    },
  )
  .refine((value) => value.kind !== "native" || Boolean(value.nativeProvider), {
    message: "A native provider is required.",
    path: ["nativeProvider"],
  })
  .refine(
    (value) =>
      !(value.kind === "native" && value.nativeProvider === "openai-codex") ||
      (!value.apiKey && !value.baseUrl),
    {
      message: "Codex subscriptions use native OAuth and the native endpoint.",
      path: ["nativeProvider"],
    },
  );
export type ProviderInput = z.infer<typeof providerInputSchema>;
export function isCodexProvider(
  provider?: Pick<ProviderInput, "kind" | "nativeProvider">,
): boolean {
  return (
    provider?.kind === "native" && provider.nativeProvider === "openai-codex"
  );
}
export function configuredModelIds(
  provider: Pick<ProviderInput, "model" | "models">,
): string[] {
  return provider.models ?? [provider.model];
}
export function modelDisplayName(
  provider: Pick<ProviderInput, "modelNames">,
  model: string,
): string {
  const names = provider.modelNames;
  return names && Object.hasOwn(names, model)
    ? names[model]?.trim() || model
    : model;
}
export type PublicProvider = Omit<ProviderInput, "apiKey"> & {
  id: string;
  hasApiKey: boolean;
  credentialsLocked?: boolean;
};
export type ProviderSettings = {
  providers: PublicProvider[];
  activeProviderId: string;
  activeModel?: string;
  thinkingLevels?: ThinkingLevel[];
};
export type ProviderModel = {
  id: string;
  name: string;
  thinkingLevels: ThinkingLevel[];
  contextWindow?: number;
  maxTokens?: number;
  input?: ("text" | "image")[];
  source?: "sdk" | "remote" | "custom";
};
export type ProviderCatalog = {
  providers: {
    id: string;
    name: string;
    baseUrl: string;
    authType?: "oauth";
    models: ProviderModel[];
  }[];
};
export type ProviderModelList = { models: ProviderModel[] };
export type ModelProbeResult = {
  model: string;
  results: {
    level: ThinkingLevel;
    status: "accepted" | "rejected" | "inconclusive";
    reason:
      | "accepted"
      | "invalidParameter"
      | "authentication"
      | "rateLimited"
      | "timeout"
      | "requestFailed"
      | "noEffortParameter"
      | "notRun";
    parameter?: string;
    httpStatus?: number;
    outputTokens: number | null;
    reasoningTokens: number | null;
    durationMs: number;
  }[];
};
export type ModelConnectionTestResult = {
  ok: boolean;
  latencyMs: number;
  reason?:
    | "authentication"
    | "rateLimited"
    | "timeout"
    | "modelNotFound"
    | "requestFailed";
  httpStatus?: number;
};
export const modelSelectionSchema = z.object({
  providerId: z.string().min(1),
  model: z.string().trim().min(1).max(200),
});
export const DEMO_PROVIDER_ID = "demo";

export const providerLoginSchema = z
  .object({ method: z.enum(["browser", "device_code"]) })
  .strict();
export const providerLoginInputSchema = z
  .object({
    promptId: z.string().uuid(),
    value: z.string().trim().min(1).max(8192),
  })
  .strict();
export type ProviderLogin = {
  id: string;
  status: "pending" | "complete" | "cancelled" | "failed";
  url?: string;
  deviceCode?: string;
  promptId?: string;
};
export type ProviderAuthStatus = { authenticated: boolean };

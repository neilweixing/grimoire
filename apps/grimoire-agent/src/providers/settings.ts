import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { JsonFileStore } from "../shared/json-file-store.js";
import { ProviderAuthService } from "./provider-auth.js";
import {
  CredentialsLockedError,
  decodeEncryptedSecret,
  encodeEncryptedSecret,
  isEncryptedSecret,
  migrateFileSecrets,
  type SecretCipher,
} from "./secret-store.js";
import { defaultSettingsPath } from "../runtime-paths.js";
import {
  DEMO_PROVIDER_ID,
  configuredModelIds,
  errorMessageFor,
  providerInputSchema,
  type ProviderInput,
  type ProviderSettings,
  type ModelCapabilities,
} from "@grimoire/core";

export type StoredProvider = ProviderInput & { id: string };
type StoredSettings = {
  providers: StoredProvider[];
  activeProviderId: string;
  activeModel?: string;
};

function normalizedProviderInput(input: ProviderInput): ProviderInput {
  if (!input.modelNames) return input;
  const models = new Set(configuredModelIds(input));
  const modelNames = Object.fromEntries(
    Object.entries(input.modelNames).flatMap(([model, name]) => {
      const trimmed = name.trim();
      return models.has(model) && trimmed && trimmed !== model
        ? [[model, trimmed]]
        : [];
    }),
  );
  const { modelNames: _ignored, ...rest } = input;
  return Object.keys(modelNames).length ? { ...rest, modelNames } : rest;
}

export class SettingsStore {
  private state: StoredSettings;
  readonly auth: ProviderAuthService;
  private readonly store: JsonFileStore<StoredSettings>;
  private readonly lockedProviders = new Set<string>();
  private cipher?: SecretCipher;
  constructor(
    private readonly filePath = process.env.GRIMOIRE_SETTINGS_FILE ||
      process.env.DATAPI_SETTINGS_FILE ||
      defaultSettingsPath,
  ) {
    this.auth = new ProviderAuthService(
      join(dirname(filePath), "provider-auth.json"),
    );
    this.store = new JsonFileStore<StoredSettings>(filePath);
    this.state = { providers: [], activeProviderId: DEMO_PROVIDER_ID };
    this.loadState();
  }
  private loadState() {
    const parsed = this.store.read();
    if (!parsed) {
      this.state = { providers: [], activeProviderId: DEMO_PROVIDER_ID };
      return;
    }
    if (
      !Array.isArray(parsed.providers) ||
      typeof parsed.activeProviderId !== "string"
    ) {
      throw new Error(errorMessageFor("en", "malformedProviderConfig"));
    }
    this.state = {
      providers: parsed.providers.map((p) => {
        const parsedProvider = providerInputSchema.parse(p);
        return {
          ...normalizedProviderInput({
            ...parsedProvider,
            models: p.models ?? [
              ...new Set([
                p.model,
                ...Object.keys(p.modelOverrides ?? {}),
                ...(parsed.activeProviderId === p.id && parsed.activeModel
                  ? [parsed.activeModel]
                  : []),
              ]),
            ],
          }),
          id: p.id,
        };
      }),
      activeProviderId: parsed.activeProviderId,
      activeModel: parsed.activeModel,
    };
  }

  /** Attach a desktop secret cipher and lazily migrate plaintext provider keys. */
  async initializeSecrets(cipher: SecretCipher) {
    this.cipher = cipher;
    try {
      await migrateFileSecrets({
        filePath: this.filePath,
        cipher,
        read: () => this.store.read(),
        write: (value) => this.store.write(value as StoredSettings),
        collect: (value) => {
          const raw = value as StoredSettings | undefined;
          return (raw?.providers ?? []).map((provider) => ({
            get: () => provider.apiKey,
            set: (next) => {
              if (next === undefined) delete provider.apiKey;
              else provider.apiKey = next;
            },
          }));
        },
      });
    } catch (error) {
      // A failed migration leaves the original file untouched; surface the
      // problem through console while the app keeps running with plaintext.
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        "Credential encryption is unavailable; keeping plaintext:",
        message,
      );
    }
    this.store.clearCache();
    this.loadState();
    await this.resolveSecrets();
  }
  private async resolveSecrets() {
    if (!this.cipher) return;
    if (
      !this.state.providers.some((provider) =>
        isEncryptedSecret(provider.apiKey),
      )
    )
      return;
    for (const provider of this.state.providers) {
      if (!isEncryptedSecret(provider.apiKey)) continue;
      try {
        // Keep the envelope in storage; decrypted values are resolved on demand.
        await this.cipher.decrypt(decodeEncryptedSecret(provider.apiKey!)!);
        this.lockedProviders.delete(provider.id);
      } catch {
        this.lockedProviders.add(provider.id);
      }
    }
  }
  credentialsLocked(id: string) {
    return this.lockedProviders.has(id);
  }
  /** Return a decrypted copy suitable for runtime use, or throw when locked. */
  async resolvedProvider(id: string): Promise<StoredProvider | undefined> {
    const provider = this.get(id);
    if (!provider) return undefined;
    if (this.lockedProviders.has(id)) throw new CredentialsLockedError();
    if (!isEncryptedSecret(provider.apiKey) || !this.cipher) return provider;
    try {
      return {
        ...provider,
        apiKey: await this.cipher.decrypt(
          decodeEncryptedSecret(provider.apiKey!)!,
        ),
      };
    } catch {
      this.lockedProviders.add(id);
      throw new CredentialsLockedError();
    }
  }
  publicSettings(): ProviderSettings {
    return {
      activeProviderId: this.state.activeProviderId,
      ...(this.state.activeModel
        ? { activeModel: this.state.activeModel }
        : {}),
      providers: this.state.providers.map(({ apiKey, ...provider }) => ({
        ...provider,
        hasApiKey: Boolean(apiKey),
        ...(this.lockedProviders.has(provider.id)
          ? { credentialsLocked: true }
          : {}),
      })),
    };
  }

  active(): StoredProvider | undefined {
    const provider = this.get(this.state.activeProviderId);
    if (
      !provider ||
      !this.state.activeModel ||
      this.state.activeModel === provider.model
    )
      return provider;
    return {
      ...provider,
      model: this.state.activeModel,
      contextWindow: undefined,
    };
  }

  get(id: string): StoredProvider | undefined {
    return this.state.providers.find((provider) => provider.id === id);
  }

  selectModel(id: string, model: string): void {
    if (id === DEMO_PROVIDER_ID) {
      this.activate(id);
      return;
    }
    const provider = this.get(id);
    if (!provider) throw new Error(errorMessageFor("en", "missingProvider"));
    if (!configuredModelIds(provider).includes(model))
      throw new Error(errorMessageFor("en", "modelNotConfigured"));
    this.persist({ ...this.state, activeProviderId: id, activeModel: model });
  }

  async saveWithSecrets(
    input: ProviderInput,
    id: string = randomUUID(),
  ): Promise<void> {
    this.save(input, id);
    if (!this.cipher || !(await this.cipher.available())) return;
    for (const provider of this.state.providers) {
      if (!provider.apiKey || isEncryptedSecret(provider.apiKey)) continue;
      provider.apiKey = encodeEncryptedSecret(
        await this.cipher.encrypt(provider.apiKey),
      );
    }
    this.store.write(this.state);
  }
  save(input: ProviderInput, id: string = randomUUID()): void {
    input = normalizedProviderInput(input);
    const previous = this.state.providers.find((p) => p.id === id);
    const sameConnection =
      previous &&
      previous.kind === input.kind &&
      previous.nativeProvider === input.nativeProvider &&
      (previous.baseUrl || "") === (input.baseUrl || "");
    const provider = {
      ...input,
      models: configuredModelIds(input),
      id,
      apiKey: input.apiKey || (sameConnection ? previous.apiKey : undefined),
    };
    const providers = this.state.providers.filter((p) => p.id !== id);
    this.persist({
      ...this.state,
      providers: [...providers, provider],
      activeModel:
        this.state.activeProviderId === id &&
        (input.model !== previous?.model ||
          !configuredModelIds(provider).includes(
            this.state.activeModel ?? input.model,
          ))
          ? undefined
          : this.state.activeModel,
    });
  }

  cacheModelMetadata(
    id: string,
    metadata: Record<string, ModelCapabilities>,
  ): void {
    const provider = this.get(id);
    if (!provider || !Object.keys(metadata).length) return;
    const merged = { ...provider.modelMetadata, ...metadata };
    if (JSON.stringify(provider.modelMetadata) === JSON.stringify(merged))
      return;
    this.persist({
      ...this.state,
      providers: this.state.providers.map((entry) =>
        entry.id === id ? { ...entry, modelMetadata: merged } : entry,
      ),
    });
  }

  has(id: string): boolean {
    return this.state.providers.some((p) => p.id === id);
  }

  activate(id: string): void {
    if (id !== DEMO_PROVIDER_ID && !this.has(id))
      throw new Error(errorMessageFor("zh", "missingProvider"));
    this.persist({
      ...this.state,
      activeProviderId: id,
      activeModel: undefined,
    });
  }

  remove(id: string): void {
    this.persist({
      providers: this.state.providers.filter((p) => p.id !== id),
      activeProviderId:
        this.state.activeProviderId === id
          ? DEMO_PROVIDER_ID
          : this.state.activeProviderId,
      activeModel:
        this.state.activeProviderId === id ? undefined : this.state.activeModel,
    });
  }

  private persist(next: StoredSettings): void {
    this.store.write(next);
    this.state = next;
  }
}

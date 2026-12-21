import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { JsonFileStore, readJsonFile } from "../shared/json-file-store.js";
import { ProviderAuthService } from "./provider-auth.js";
import {
  CredentialsLockedError,
  decodeEncryptedSecret,
  encryptVerifiedSecret,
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
type EnvelopeRecord = { ciphertext: string; plain?: string };
type KeyPlan =
  | { kind: "none" }
  | { kind: "plain"; plain: string }
  | { kind: "envelope"; ciphertext: string; plain?: string };
type PlannedProvider = { provider: StoredProvider; key: KeyPlan };
type WritePlan = { state: StoredSettings; providers: PlannedProvider[] };
type MutationResult = {
  next: StoredSettings;
  dropped: Set<string>;
  skip?: boolean;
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

/** Bound all credential operations during startup so a stalled keychain cannot block launch. */
function budgetedCipher(
  cipher: SecretCipher,
  deadline: number,
  timeoutMs: number,
): SecretCipher {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0)
      throw new Error(
        `Credential initialization exceeded its ${timeoutMs}ms budget.`,
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `Credential initialization exceeded its ${timeoutMs}ms budget.`,
                ),
              ),
            remaining,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  return {
    available: () => run(() => cipher.available()),
    encrypt: (plain) => run(() => cipher.encrypt(plain)),
    decrypt: (value) => run(() => cipher.decrypt(value)),
  };
}

const CREDENTIAL_RETRY_INTERVAL_MS = 5_000;

export class SettingsStore {
  private state: StoredSettings;
  readonly auth: ProviderAuthService;
  private readonly store: JsonFileStore<StoredSettings>;
  /** Encrypted envelopes kept per provider so unchanged plaintext can be written back as ciphertext. */
  private envelopes = new Map<string, EnvelopeRecord>();
  private cipher?: SecretCipher;
  private queue: Promise<unknown> = Promise.resolve();
  private refreshing?: Promise<boolean>;
  private credentialRetryTimer?: ReturnType<typeof setTimeout>;
  private lastCredentialAttempt = 0;
  private disposed = false;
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
    this.envelopes = new Map();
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
        let apiKey = parsedProvider.apiKey;
        if (isEncryptedSecret(apiKey)) {
          // Keep the ciphertext envelope aside and do not expose it as a key.
          this.envelopes.set(p.id, { ciphertext: apiKey! });
          apiKey = undefined;
        }
        return {
          ...normalizedProviderInput({
            ...parsedProvider,
            ...(apiKey === undefined ? { apiKey: undefined } : { apiKey }),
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
          ...(apiKey === undefined ? { apiKey: undefined } : {}),
          id: p.id,
        };
      }),
      activeProviderId: parsed.activeProviderId,
      activeModel: parsed.activeModel,
    };
  }

  /** Attach a desktop secret cipher and lazily migrate plaintext provider keys. */
  async initializeSecrets(
    cipher: SecretCipher,
    options: { timeoutMs?: number } = {},
  ) {
    const timeoutMs = options.timeoutMs;
    const bounded =
      timeoutMs !== undefined && timeoutMs > 0
        ? budgetedCipher(cipher, Date.now() + timeoutMs, timeoutMs)
        : cipher;
    this.cipher = bounded;
    try {
      try {
        await migrateFileSecrets({
          filePath: this.filePath,
          cipher: bounded,
          // Read straight from disk: the JsonFileStore cache is updated in place
          // by write() and would not verify the persisted round-trip.
          read: () => readJsonFile<StoredSettings>(this.filePath),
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
      await this.refreshCredentials();
    } finally {
      // Further retries use the real cipher with its normal per-call timeouts.
      this.cipher = cipher;
    }
  }

  /**
   * Retry decryption of locked envelopes and encrypt any plaintext keys saved
   * while the keychain was unavailable. Returns true when at least one
   * provider became available again (for example after unlocking the keychain).
   */
  refreshCredentials(): Promise<boolean> {
    if (!this.cipher) return Promise.resolve(false);
    if (this.refreshing) return this.refreshing;
    const task = this.resolveCredentials()
      .catch(() => false)
      .finally(() => {
        if (this.refreshing === task) this.refreshing = undefined;
        // Keep retrying in the background with a throttle until unlock succeeds.
        if (!this.disposed && this.needsCredentialRefresh())
          this.requestCredentialRefresh();
      });
    this.refreshing = task;
    return task;
  }

  private lockedProviderIds() {
    return [...this.envelopes.keys()].filter((id) => {
      const provider = this.get(id);
      return Boolean(provider && !provider.apiKey);
    });
  }

  private needsCredentialRefresh() {
    return Boolean(
      this.cipher &&
      (this.lockedProviderIds().length || this.hasPendingPlaintext()),
    );
  }

  private async resolveCredentials(): Promise<boolean> {
    if (!this.cipher) return false;
    const locked = this.lockedProviderIds();
    const pendingPlaintext = this.hasPendingPlaintext();
    if (!locked.length && !pendingPlaintext) {
      this.resetCredentialRetry();
      return false;
    }
    this.lastCredentialAttempt = Date.now();
    const available = await this.cipher.available().catch(() => false);
    if (!available) return false;
    let unlocked = false;
    for (const id of locked) {
      const envelope = this.envelopes.get(id);
      const provider = this.get(id);
      if (!envelope || !provider || provider.apiKey) continue;
      try {
        const plain = await this.cipher.decrypt(
          decodeEncryptedSecret(envelope.ciphertext)!,
        );
        provider.apiKey = plain;
        this.envelopes.set(id, { ciphertext: envelope.ciphertext, plain });
        unlocked = true;
      } catch {
        // The envelope remains locked until the keychain can decrypt it.
      }
    }
    if (pendingPlaintext && this.hasPendingPlaintext())
      await this.encryptPendingPlaintext();
    if (!this.lockedProviderIds().length && !this.hasPendingPlaintext())
      this.resetCredentialRetry();
    return unlocked;
  }

  /**
   * Schedule a throttled background retry when credentials are still locked.
   * Safe to call from unrelated API requests without awaiting the keychain.
   */
  requestCredentialRefresh(): void {
    if (this.disposed || !this.needsCredentialRefresh()) return;
    if (this.credentialRetryTimer || this.refreshing) return;
    const elapsed = this.lastCredentialAttempt
      ? Date.now() - this.lastCredentialAttempt
      : CREDENTIAL_RETRY_INTERVAL_MS;
    const wait = Math.max(0, CREDENTIAL_RETRY_INTERVAL_MS - elapsed);
    this.credentialRetryTimer = setTimeout(() => {
      this.credentialRetryTimer = undefined;
      void this.runScheduledCredentialRefresh();
    }, wait);
    this.credentialRetryTimer.unref?.();
  }

  private async runScheduledCredentialRefresh() {
    if (this.disposed || !this.needsCredentialRefresh()) return;
    await this.refreshCredentials();
  }

  private resetCredentialRetry() {
    this.lastCredentialAttempt = 0;
    if (this.credentialRetryTimer) {
      clearTimeout(this.credentialRetryTimer);
      this.credentialRetryTimer = undefined;
    }
  }

  dispose() {
    this.disposed = true;
    this.resetCredentialRetry();
  }
  private hasPendingPlaintext() {
    return this.state.providers.some((provider) => {
      if (!provider.apiKey) return false;
      const envelope = this.envelopes.get(provider.id);
      return !envelope || envelope.plain !== provider.apiKey;
    });
  }
  private async encryptPendingPlaintext() {
    if (!this.cipher || !this.hasPendingPlaintext()) return;
    await this.enqueue(async () => {
      if (!this.hasPendingPlaintext()) return;
      try {
        const plan = this.planWrite(this.state, new Set());
        const envelopes = await this.executeWrite(plan);
        this.envelopes = envelopes;
      } catch {
        // Keep plaintext for now; the next refresh retries once the keychain
        // can encrypt and decrypt consistently again.
      }
    });
  }
  credentialsLocked(id: string) {
    const provider = this.get(id);
    return Boolean(provider && !provider.apiKey && this.envelopes.has(id));
  }
  /** Return a runtime-ready provider, or throw when its credentials are locked. */
  async resolvedProvider(id: string): Promise<StoredProvider | undefined> {
    if (this.credentialsLocked(id)) await this.refreshCredentials();
    if (this.credentialsLocked(id)) throw new CredentialsLockedError();
    return this.get(id);
  }
  publicSettings(): ProviderSettings {
    return {
      activeProviderId: this.state.activeProviderId,
      ...(this.state.activeModel
        ? { activeModel: this.state.activeModel }
        : {}),
      providers: this.state.providers.map(({ apiKey, ...provider }) => ({
        ...provider,
        hasApiKey: Boolean(apiKey) || this.envelopes.has(provider.id),
        ...(this.credentialsLocked(provider.id)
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
    this.applyMutation((state) => ({
      next: { ...state, activeProviderId: id, activeModel: model },
      dropped: new Set<string>(),
    }));
  }

  async saveWithSecrets(
    input: ProviderInput,
    id: string = randomUUID(),
  ): Promise<void> {
    await this.enqueue(async () => {
      const { next, dropped } = this.buildSave(input, id);
      const plan = this.planWrite(next, dropped);
      if (!this.cipher) {
        this.writePlain(plan);
        this.state = next;
        return;
      }
      const envelopes = await this.executeWrite(plan);
      this.state = next;
      this.envelopes = envelopes;
    });
  }
  /** Wait for queued persistence writes and propagate their failure. */
  async flush(): Promise<void> {
    const tail = this.queue;
    try {
      await tail;
    } catch (error) {
      if (this.queue === tail) this.queue = Promise.resolve();
      throw error;
    }
  }
  save(input: ProviderInput, id: string = randomUUID()): void {
    this.applyMutation((state) => this.buildSave(input, id, state));
  }
  private buildSave(
    input: ProviderInput,
    id: string,
    current: StoredSettings = this.state,
  ): MutationResult {
    input = normalizedProviderInput(input);
    const previous = current.providers.find((p) => p.id === id);
    const sameConnection =
      previous &&
      previous.kind === input.kind &&
      previous.nativeProvider === input.nativeProvider &&
      (previous.baseUrl || "") === (input.baseUrl || "");
    const dropped = new Set<string>();
    let apiKey: string | undefined;
    if (input.apiKey) apiKey = input.apiKey;
    else if (sameConnection) {
      // Keep a decrypted key, or leave the stored envelope untouched when locked.
      if (previous?.apiKey) apiKey = previous.apiKey;
    } else dropped.add(id);
    const provider = {
      ...input,
      models: configuredModelIds(input),
      id,
      ...(apiKey === undefined ? { apiKey: undefined } : { apiKey }),
    };
    const providers = current.providers.filter((p) => p.id !== id);
    const next: StoredSettings = {
      ...current,
      providers: [...providers, provider],
      activeModel:
        current.activeProviderId === id &&
        (input.model !== previous?.model ||
          !configuredModelIds(provider).includes(
            current.activeModel ?? input.model,
          ))
          ? undefined
          : current.activeModel,
    };
    return { next, dropped };
  }

  cacheModelMetadata(
    id: string,
    metadata: Record<string, ModelCapabilities>,
  ): void {
    this.applyMutation((state) => {
      const provider = state.providers.find((p) => p.id === id);
      if (!provider || !Object.keys(metadata).length)
        return { next: state, dropped: new Set<string>(), skip: true };
      const merged = { ...provider.modelMetadata, ...metadata };
      if (JSON.stringify(provider.modelMetadata) === JSON.stringify(merged))
        return { next: state, dropped: new Set<string>(), skip: true };
      return {
        next: {
          ...state,
          providers: state.providers.map((entry) =>
            entry.id === id ? { ...entry, modelMetadata: merged } : entry,
          ),
        },
        dropped: new Set<string>(),
      };
    });
  }

  has(id: string): boolean {
    return this.state.providers.some((p) => p.id === id);
  }

  activate(id: string): void {
    if (id !== DEMO_PROVIDER_ID && !this.has(id))
      throw new Error(errorMessageFor("zh", "missingProvider"));
    this.applyMutation((state) => ({
      next: { ...state, activeProviderId: id, activeModel: undefined },
      dropped: new Set<string>(),
    }));
  }

  remove(id: string): void {
    this.applyMutation((state) => ({
      next: {
        providers: state.providers.filter((p) => p.id !== id),
        activeProviderId:
          state.activeProviderId === id
            ? DEMO_PROVIDER_ID
            : state.activeProviderId,
        activeModel:
          state.activeProviderId === id ? undefined : state.activeModel,
      },
      dropped: new Set<string>(),
    }));
  }

  private applyMutation(
    mutate: (state: StoredSettings) => MutationResult,
  ): void {
    const previous = this.state;
    const outcome = mutate(previous);
    if (outcome.skip) return;
    if (!this.cipher) {
      const plan = this.planWrite(outcome.next, outcome.dropped);
      this.writePlain(plan);
      this.state = outcome.next;
      return;
    }
    // Update in-memory state immediately for synchronous runtime reads, then
    // persist in order. The queued task re-applies the mutation to the latest
    // state and envelopes so interleaved writes never lose or resurrect data.
    this.state = outcome.next;
    void this.enqueue(async () => {
      const base = this.state;
      const current = mutate(base);
      if (current.skip) return;
      const plan = this.planWrite(current.next, current.dropped);
      try {
        const envelopes = await this.executeWrite(plan);
        this.envelopes = envelopes;
        // Only adopt the written state when no later optimistic mutation
        // happened while the write was in flight.
        if (this.state === base) this.state = current.next;
      } catch (error) {
        if (this.state === base) this.state = previous;
        throw error;
      }
    });
  }

  private planWrite(next: StoredSettings, dropped: Set<string>): WritePlan {
    const providers = next.providers.map((provider) => {
      let key: KeyPlan;
      if (provider.apiKey) {
        const envelope = this.envelopes.get(provider.id);
        key =
          envelope && envelope.plain === provider.apiKey
            ? {
                kind: "envelope",
                ciphertext: envelope.ciphertext,
                plain: provider.apiKey,
              }
            : { kind: "plain", plain: provider.apiKey };
      } else if (!dropped.has(provider.id) && this.envelopes.has(provider.id)) {
        const envelope = this.envelopes.get(provider.id)!;
        key = {
          kind: "envelope",
          ciphertext: envelope.ciphertext,
          ...(envelope.plain !== undefined ? { plain: envelope.plain } : {}),
        };
      } else key = { kind: "none" };
      return { provider, key };
    });
    return { state: next, providers };
  }

  private writePlain(plan: WritePlan) {
    const { providers, envelopes } = this.materializePlain(plan);
    this.store.write({
      providers,
      activeProviderId: plan.state.activeProviderId,
      ...(plan.state.activeModel !== undefined
        ? { activeModel: plan.state.activeModel }
        : {}),
    });
    this.envelopes = envelopes;
  }

  private materializePlain(plan: WritePlan) {
    const providers: StoredProvider[] = [];
    const envelopes = new Map<string, EnvelopeRecord>();
    for (const { provider, key } of plan.providers) {
      const { apiKey: _existing, ...rest } = provider;
      if (key.kind === "envelope") {
        providers.push({ ...rest, apiKey: key.ciphertext });
        envelopes.set(provider.id, {
          ciphertext: key.ciphertext,
          ...(key.plain !== undefined ? { plain: key.plain } : {}),
        });
      } else if (key.kind === "plain") {
        providers.push({ ...rest, apiKey: key.plain });
      } else {
        providers.push({ ...rest });
      }
    }
    return { providers, envelopes };
  }

  private async executeWrite(plan: WritePlan) {
    const needsEncryption = plan.providers.some(
      ({ key }) => key.kind === "plain",
    );
    const available =
      needsEncryption && this.cipher
        ? await this.cipher.available().catch(() => false)
        : false;
    const providers: StoredProvider[] = [];
    const envelopes = new Map<string, EnvelopeRecord>();
    for (const { provider, key } of plan.providers) {
      const { apiKey: _existing, ...rest } = provider;
      if (key.kind === "envelope") {
        providers.push({ ...rest, apiKey: key.ciphertext });
        envelopes.set(provider.id, {
          ciphertext: key.ciphertext,
          ...(key.plain !== undefined ? { plain: key.plain } : {}),
        });
      } else if (key.kind === "plain") {
        if (this.cipher && available) {
          const ciphertext = await encryptVerifiedSecret(
            this.cipher,
            key.plain,
          );
          providers.push({ ...rest, apiKey: ciphertext });
          envelopes.set(provider.id, { ciphertext, plain: key.plain });
        } else {
          providers.push({ ...rest, apiKey: key.plain });
        }
      } else {
        providers.push({ ...rest });
      }
    }
    this.store.write({
      providers,
      activeProviderId: plan.state.activeProviderId,
      ...(plan.state.activeModel !== undefined
        ? { activeModel: plan.state.activeModel }
        : {}),
    });
    return envelopes;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => undefined).then(task);
    this.queue = run;
    run.catch((error: unknown) => {
      console.warn(
        "Credential persistence failed; keeping the previous file:",
        String(error),
      );
    });
    return run;
  }
}

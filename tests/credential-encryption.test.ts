import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
import { createApp } from "../apps/grimoire-agent/src/app";
import { providerRuntime } from "../apps/grimoire-agent/src/providers/agent";
import {
  ENCRYPTED_SECRET_PREFIX,
  migrateFileSecrets,
  type SecretCipher,
} from "../apps/grimoire-agent/src/providers/secret-store";
import { JsonFileStore } from "../apps/grimoire-agent/src/shared/json-file-store";

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "grimoire-credential-encryption-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

function fakeCipher(available = true): SecretCipher & { calls: number } {
  const key = "fixture-key";
  const cipher = {
    calls: 0,
    available: async () => available,
    encrypt: async (plain: string) => {
      cipher.calls++;
      return Buffer.from(`${key}:${plain}`).toString("base64");
    },
    decrypt: async (value: string) => {
      cipher.calls++;
      const decoded = Buffer.from(value, "base64").toString("utf8");
      if (!decoded.startsWith(`${key}:`)) throw new Error("Cannot decrypt");
      return decoded.slice(key.length + 1);
    },
  };
  return cipher;
}

function writeProviders(path: string) {
  writeFileSync(
    path,
    JSON.stringify({
      providers: [
        {
          id: "fixture",
          name: "Fixture",
          kind: "openai-compatible",
          model: "model-a",
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "sk-plain-secret",
        },
      ],
      activeProviderId: "fixture",
    }),
  );
}

it("migrates plaintext secrets with a backup and round-trip self check", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const settings = new SettingsStore(path);
  const cipher = fakeCipher();
  await settings.initializeSecrets(cipher);
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(
    true,
  );
  const backup = join(directory, "providers.json.pre-encrypt.bak");
  // The plaintext backup exists only during the swap and is removed after.
  expect(existsSync(backup)).toBe(false);
  expect(readFileSync(path, "utf8")).not.toContain("sk-plain-secret");
  expect(settings.credentialsLocked("fixture")).toBe(false);
  const resolved = await settings.resolvedProvider("fixture");
  expect(resolved?.apiKey).toBe("sk-plain-secret");
});

it("leaves the original file untouched when the keychain is unavailable", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const before = readFileSync(path, "utf8");
  const settings = new SettingsStore(path);
  const result = await migrateFileSecrets({
    filePath: path,
    cipher: fakeCipher(false),
    read: () => JSON.parse(readFileSync(path, "utf8")),
    write: (value) => new JsonFileStore<unknown>(path).write(value),
    collect: (value: any) => [
      {
        get: () => value.providers[0].apiKey,
        set: (next) => {
          value.providers[0].apiKey = next;
        },
      },
    ],
  });
  expect(result).toEqual({ migrated: 0, skipped: true });
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(settings.publicSettings().providers[0]).toMatchObject({
    id: "fixture",
    hasApiKey: true,
  });
});

it("aborts without overwriting when encryption fails self check", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const before = readFileSync(path, "utf8");
  const cipher = fakeCipher();
  cipher.decrypt = async () => "different";
  await expect(
    migrateFileSecrets({
      filePath: path,
      cipher,
      read: () => JSON.parse(readFileSync(path, "utf8")),
      write: (value) => new JsonFileStore<unknown>(path).write(value),
      collect: (value: any) => [
        {
          get: () => value.providers[0].apiKey,
          set: (next) => {
            value.providers[0].apiKey = next;
          },
        },
      ],
    }),
  ).rejects.toThrow("self check failed");
  expect(readFileSync(path, "utf8")).toBe(before);
});

it("marks encrypted providers locked when the keychain cannot decrypt", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher());
  const settings = new SettingsStore(path);
  const locked: SecretCipher = {
    available: async () => true,
    encrypt: async () => {
      throw new Error("locked");
    },
    decrypt: async () => {
      throw new Error("locked");
    },
  };
  await settings.initializeSecrets(locked).catch(() => undefined);
  expect(settings.credentialsLocked("fixture")).toBe(true);
  expect(settings.publicSettings().providers[0]).toMatchObject({
    credentialsLocked: true,
    hasApiKey: true,
  });
  await expect(settings.resolvedProvider("fixture")).rejects.toThrow(
    /钥匙串|keychain/i,
  );
});

it("does not probe the keychain when no plaintext secret exists", async () => {
  const path = join(directory, "providers.json");
  writeFileSync(
    path,
    JSON.stringify({
      providers: [
        {
          id: "oauth",
          name: "OpenAI Codex",
          kind: "native",
          nativeProvider: "openai-codex",
          model: "gpt-5",
        },
      ],
      activeProviderId: "oauth",
    }),
  );
  let probed = 0;
  const settings = new SettingsStore(path);
  await settings.initializeSecrets({
    available: async () => {
      probed++;
      return false;
    },
    encrypt: async () => {
      throw new Error("unused");
    },
    decrypt: async () => {
      throw new Error("unused");
    },
  });
  expect(probed).toBe(0);
  expect(settings.credentialsLocked("oauth")).toBe(false);
});

it("skips migration without touching the file when encryption is unavailable", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const before = readFileSync(path, "utf8");
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(false));
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(existsSync(`${path}.pre-encrypt.bak`)).toBe(false);
  expect(settings.credentialsLocked("fixture")).toBe(false);
  expect(settings.publicSettings().providers[0]).toMatchObject({
    id: "fixture",
    hasApiKey: true,
  });
});

it("migrates mixed provider lists by original field position", async () => {
  const path = join(directory, "providers.json");
  writeFileSync(
    path,
    JSON.stringify({
      providers: [
        {
          id: "keyless",
          name: "Keyless",
          kind: "openai-compatible",
          model: "model-a",
          baseUrl: "http://127.0.0.1:1/v1",
        },
        {
          id: "secret",
          name: "Secret",
          kind: "openai-compatible",
          model: "model-a",
          baseUrl: "http://127.0.0.1:2/v1",
          apiKey: "sk-later-secret",
        },
      ],
      activeProviderId: "secret",
    }),
  );
  const settings = new SettingsStore(path);
  const cipher = fakeCipher();
  await settings.initializeSecrets(cipher);
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey).toBeUndefined();
  expect(stored.providers[1].apiKey.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(
    true,
  );
  expect(settings.credentialsLocked("secret")).toBe(false);
  expect(settings.get("secret")?.apiKey).toBe("sk-later-secret");
});

it("feeds decrypted keys to the runtime and never exposes the envelope", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(true));
  expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");
  expect(settings.active()?.apiKey).toBe("sk-plain-secret");
  const runtime = providerRuntime(settings.active()!);
  expect(JSON.stringify(runtime.model)).not.toContain(ENCRYPTED_SECRET_PREFIX);
  expect(settings.publicSettings().providers[0]?.hasApiKey).toBe(true);
  expect(JSON.stringify(settings.publicSettings())).not.toContain(
    ENCRYPTED_SECRET_PREFIX,
  );
});

it("encrypts updated keys saved through the provider API", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(true));
  const app = createApp(settings, { dataDir: join(directory, "data") });
  const response = await app.request("/api/providers/fixture", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "sk-updated-secret",
    }),
  });
  expect(response.status).toBe(200);
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(
    true,
  );
  expect(readFileSync(path, "utf8")).not.toContain("sk-updated-secret");
  expect(settings.get("fixture")?.apiKey).toBe("sk-updated-secret");
  await app.dispose();
});

it("rejects runtime use of a locked provider instead of sending its envelope", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher(true));
  const settings = new SettingsStore(path);
  const locked: SecretCipher = {
    available: async () => false,
    encrypt: async () => {
      throw new Error("locked");
    },
    decrypt: async () => {
      throw new Error("locked");
    },
  };
  await settings.initializeSecrets(locked);
  expect(settings.credentialsLocked("fixture")).toBe(true);
  expect(settings.get("fixture")?.apiKey).toBeUndefined();
  await expect(settings.resolvedProvider("fixture")).rejects.toThrow(
    /钥匙串|keychain/i,
  );
  const app = createApp(settings, { dataDir: join(directory, "data") });
  const chat = await app.request("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [
        {
          id: "m1",
          role: "user",
          content: [{ type: "text", text: "hi" }],
        },
      ],
    }),
  });
  expect(chat.status).toBe(423);
  await app.dispose();
});

it("keeps decrypted keys in memory across normal restarts and encrypts writes", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const first = new SettingsStore(path);
  await first.initializeSecrets(fakeCipher(true));
  const second = new SettingsStore(path);
  await second.initializeSecrets(fakeCipher(true));
  expect(second.active()?.apiKey).toBe("sk-plain-secret");
  await second.saveWithSecrets(
    {
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "sk-second-secret",
    },
    "fixture",
  );
  expect(JSON.parse(readFileSync(path, "utf8")).providers[0].apiKey).toMatch(
    /^enc:safeStorage:v1:/,
  );
});

it("does not overwrite stored envelopes for locked providers on unrelated saves", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher(true));
  const settings = new SettingsStore(path);
  await settings.initializeSecrets({
    available: async () => false,
    encrypt: async () => {
      throw new Error("unavailable");
    },
    decrypt: async () => {
      throw new Error("unavailable");
    },
  });
  await settings.saveWithSecrets(
    {
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
    },
    "fixture",
  );
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey).toMatch(/^enc:safeStorage:v1:/);
});

it("keeps existing ciphertext on disk when the keychain becomes unavailable", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const available = { value: true };
  const cipher = fakeCipher(true);
  const originalAvailable = cipher.available;
  cipher.available = async () =>
    available.value ? originalAvailable() : false;
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(cipher);
  const encryptedBefore = JSON.parse(readFileSync(path, "utf8")).providers[0]
    .apiKey;
  expect(encryptedBefore.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(true);
  // Simulate the keychain locking after startup; only metadata changes.
  available.value = false;
  settings.activate("fixture");
  await settings.flush();
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey).toBe(encryptedBefore);
  expect(readFileSync(path, "utf8")).not.toContain("sk-plain-secret");
});

it("propagates persistence failures from saveWithSecrets and provider routes", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const settings = new SettingsStore(path);
  const cipher = fakeCipher(true);
  await settings.initializeSecrets(cipher);
  const before = readFileSync(path, "utf8");
  cipher.encrypt = async () => {
    throw new Error("encryption failed");
  };
  const app = createApp(settings, { dataDir: join(directory, "data") });
  const response = await app.request("/api/providers/fixture", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "sk-new-secret",
    }),
  });
  expect(response.status).toBe(500);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");
  await app.dispose();
});

it("serializes queued writes with the envelope snapshot captured at enqueue time", async () => {
  const path = join(directory, "providers.json");
  writeFileSync(
    path,
    JSON.stringify({
      providers: [
        {
          id: "fixture",
          name: "Fixture",
          kind: "openai-compatible",
          model: "model-a",
          models: ["model-a", "model-b"],
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "sk-plain-secret",
        },
      ],
      activeProviderId: "fixture",
    }),
  );
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(true));
  const envelope = JSON.parse(readFileSync(path, "utf8")).providers[0].apiKey;
  expect(envelope.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(true);
  // Queue a metadata-only write, then enqueue a replacement key whose
  // encryption fails. The earlier write must keep the captured envelope.
  let failEncrypt = false;
  const cipher = fakeCipher(true);
  const originalEncrypt = cipher.encrypt;
  cipher.encrypt = async (plain: string) => {
    if (failEncrypt) throw new Error("encryption failed");
    return originalEncrypt(plain);
  };
  const store = new SettingsStore(path);
  await store.initializeSecrets(cipher);
  store.selectModel("fixture", "model-b");
  failEncrypt = true;
  await expect(
    store.saveWithSecrets(
      {
        name: "Fixture",
        kind: "openai-compatible",
        model: "model-a",
        models: ["model-a", "model-b"],
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "sk-replacement",
      },
      "fixture",
    ),
  ).rejects.toThrow("encryption failed");
  const after = JSON.parse(readFileSync(path, "utf8"));
  expect(after.activeModel).toBe("model-b");
  expect(after.providers[0].apiKey).toBe(envelope);
});

it("waits for queued writes before responding and during app disposal", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(true));
  const app = createApp(settings, { dataDir: join(directory, "data") });
  const selected = await app.request("/api/providers/selection", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerId: "fixture", model: "model-a" }),
  });
  expect(selected.status).toBe(200);
  expect(JSON.parse(readFileSync(path, "utf8")).activeModel).toBe("model-a");
  const activated = await app.request("/api/providers/active", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "demo" }),
  });
  expect(activated.status).toBe(200);
  await app.dispose();
  expect(JSON.parse(readFileSync(path, "utf8")).activeProviderId).toBe("demo");
});

it("unlocks credentials after the keychain becomes available without restart", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher(true));
  let unlocked = false;
  const cipher: SecretCipher = {
    available: async () => unlocked,
    encrypt: async () => {
      throw new Error("unused");
    },
    decrypt: async (value: string) => {
      if (!unlocked) throw new Error("locked");
      const decoded = Buffer.from(value, "base64").toString("utf8");
      return decoded.slice("fixture-key:".length);
    },
  };
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(cipher);
  expect(settings.credentialsLocked("fixture")).toBe(true);
  const app = createApp(settings, {
    dataDir: join(directory, "data"),
    workspace: directory,
    globalSkillRoot: join(directory, "skills"),
    systemSkillRoot: join(directory, "system-skills"),
  });
  const locked = await app.request("/api/pi/threads", {
    headers: { "X-Grimoire-Workspace": "default" },
  });
  expect(
    locked.status === 200 || locked.status === 404 || locked.status === 403,
  ).toBe(true);
  unlocked = true;
  const refreshed = await settings.refreshCredentials();
  expect(refreshed).toBe(true);
  expect(settings.credentialsLocked("fixture")).toBe(false);
  expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");
  await app.dispose();
});

it("re-encrypts plaintext keys saved while locked once the keychain unlocks", async () => {
  const path = join(directory, "providers.json");
  writeFileSync(
    path,
    JSON.stringify({ providers: [], activeProviderId: "demo" }),
  );
  let unlocked = false;
  const cipher: SecretCipher = {
    available: async () => unlocked,
    encrypt: async (plain) =>
      Buffer.from(`fixture-key:${plain}`).toString("base64"),
    decrypt: async (value) => {
      if (!unlocked) throw new Error("locked");
      const decoded = Buffer.from(value, "base64").toString("utf8");
      return decoded.slice("fixture-key:".length);
    },
  };
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(cipher);
  // Saved while the keychain is unavailable: written as plaintext for now.
  await settings.saveWithSecrets(
    {
      name: "Fixture",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "sk-saved-while-locked",
    },
    "fixture",
  );
  expect(JSON.parse(readFileSync(path, "utf8")).providers[0].apiKey).toBe(
    "sk-saved-while-locked",
  );
  unlocked = true;
  await settings.refreshCredentials();
  await settings.flush();
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.providers[0].apiKey.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(
    true,
  );
  expect(readFileSync(path, "utf8")).not.toContain("sk-saved-while-locked");
  expect(settings.get("fixture")?.apiKey).toBe("sk-saved-while-locked");
});

it("maps locked Pi routes to 423 instead of 500", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher(true));
  const settings = new SettingsStore(path);
  await settings.initializeSecrets({
    available: async () => false,
    encrypt: async () => {
      throw new Error("locked");
    },
    decrypt: async () => {
      throw new Error("locked");
    },
  });
  const app = createApp(settings, {
    dataDir: join(directory, "data"),
    workspace: directory,
    globalSkillRoot: join(directory, "skills"),
    systemSkillRoot: join(directory, "system-skills"),
  });
  const response = await app.request(
    "/api/pi/thinking-levels?provider=fixture&modelId=model-a",
  );
  expect(response.status).toBe(423);
  await app.dispose();
});

it("keeps concurrent imports and activation ordered without lost updates", async () => {
  const path = join(directory, "providers.json");
  writeFileSync(
    path,
    JSON.stringify({ providers: [], activeProviderId: "demo" }),
  );
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(fakeCipher(true));
  const app = createApp(settings, { dataDir: join(directory, "data") });
  const created = await app.request("/api/providers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Imported",
      kind: "openai-compatible",
      model: "model-a",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "sk-imported",
    }),
  });
  expect(created.status).toBe(201);
  const settingsJson = await created.json();
  const id = settingsJson.providers[0].id as string;
  const activated = await app.request("/api/providers/active", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
  expect(activated.status).toBe(200);
  const stored = JSON.parse(readFileSync(path, "utf8"));
  expect(stored.activeProviderId).toBe(id);
  expect(stored.providers[0].apiKey.startsWith(ENCRYPTED_SECRET_PREFIX)).toBe(
    true,
  );
  await app.dispose();
});

it("leaves saved keys untouched when encryption cannot decrypt back correctly", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const before = readFileSync(path, "utf8");
  const cipher = fakeCipher();
  cipher.decrypt = async () => "different";
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(cipher);
  await settings.flush();
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");

  await expect(
    settings.saveWithSecrets(
      {
        name: "Fixture",
        kind: "openai-compatible",
        model: "model-a",
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "sk-new-secret",
      },
      "fixture",
    ),
  ).rejects.toThrow(/self check|round-trip/i);
  expect(readFileSync(path, "utf8")).toBe(before);
});

it("starts with plaintext when keychain initialization exceeds its budget", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  const before = readFileSync(path, "utf8");
  const settings = new SettingsStore(path);
  const started = Date.now();
  await settings.initializeSecrets(
    {
      available: () => new Promise<boolean>(() => {}),
      encrypt: async () => {
        throw new Error("unused");
      },
      decrypt: async () => {
        throw new Error("unused");
      },
    },
    { timeoutMs: 25 },
  );
  expect(Date.now() - started).toBeLessThan(1_000);
  expect(readFileSync(path, "utf8")).toBe(before);
  expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");
});

it("does not block unrelated API requests on a slow keychain", async () => {
  const path = join(directory, "providers.json");
  writeProviders(path);
  await new SettingsStore(path).initializeSecrets(fakeCipher(true));
  let firstProbe = true;
  const slowCipher: SecretCipher = {
    available: async () => {
      if (firstProbe) {
        firstProbe = false;
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      return true;
    },
    encrypt: async () => {
      throw new Error("unused");
    },
    decrypt: async (value) => {
      const decoded = Buffer.from(value, "base64").toString("utf8");
      return decoded.slice("fixture-key:".length);
    },
  };
  const settings = new SettingsStore(path);
  await settings.initializeSecrets(slowCipher);
  expect(settings.credentialsLocked("fixture")).toBe(true);
  const app = createApp(settings, {
    dataDir: join(directory, "data"),
    workspace: directory,
    globalSkillRoot: join(directory, "skills"),
    systemSkillRoot: join(directory, "system-skills"),
  });
  try {
    const started = Date.now();
    const preferences = await app.request("/api/preferences");
    const workspaces = await app.request("/api/pi/workspaces");
    const elapsed = Date.now() - started;
    expect(preferences.status).toBe(200);
    expect(workspaces.status).toBe(200);
    expect(elapsed).toBeLessThan(150);
  } finally {
    await app.dispose();
  }
});

it("retries locked credentials in the background until unlocked", async () => {
  vi.useFakeTimers();
  try {
    const path = join(directory, "providers.json");
    writeProviders(path);
    await new SettingsStore(path).initializeSecrets(fakeCipher(true));
    let unlocked = false;
    const cipher: SecretCipher = {
      available: async () => unlocked,
      encrypt: async () => {
        throw new Error("unused");
      },
      decrypt: async (value) => {
        if (!unlocked) throw new Error("locked");
        const decoded = Buffer.from(value, "base64").toString("utf8");
        return decoded.slice("fixture-key:".length);
      },
    };
    const settings = new SettingsStore(path);
    await settings.initializeSecrets(cipher);
    expect(settings.credentialsLocked("fixture")).toBe(true);
    unlocked = true;
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(() =>
      expect(settings.credentialsLocked("fixture")).toBe(false),
    );
    expect(settings.get("fixture")?.apiKey).toBe("sk-plain-secret");
    settings.dispose();
  } finally {
    vi.useRealTimers();
  }
});

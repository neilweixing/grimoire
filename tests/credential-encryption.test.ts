import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SettingsStore } from "../apps/grimoire-agent/src/providers/settings";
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
  expect(existsSync(backup)).toBe(true);
  expect(JSON.parse(readFileSync(backup, "utf8")).providers[0].apiKey).toBe(
    "sk-plain-secret",
  );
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

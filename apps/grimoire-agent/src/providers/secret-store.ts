import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { errorMessageFor } from "@grimoire/core";

export const ENCRYPTED_SECRET_PREFIX = "enc:safeStorage:v1:";

export type SecretCipher = {
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<string>;
  decrypt(value: string): Promise<string>;
};

export class CredentialsLockedError extends Error {
  constructor(locale?: string) {
    super(errorMessageFor(locale, "credentialsLocked"));
    this.name = "CredentialsLockedError";
  }
}

export function isEncryptedSecret(value: string | undefined): boolean {
  return typeof value === "string" && value.startsWith(ENCRYPTED_SECRET_PREFIX);
}

export function encodeEncryptedSecret(ciphertext: string) {
  return `${ENCRYPTED_SECRET_PREFIX}${ciphertext}`;
}

export function decodeEncryptedSecret(value: string) {
  if (!isEncryptedSecret(value)) return undefined;
  return value.slice(ENCRYPTED_SECRET_PREFIX.length);
}

/**
 * Encrypt plaintext secrets in a JSON settings file with a backup and
 * in-memory round-trip self check. Any failure leaves the original file intact.
 */
export async function migrateFileSecrets(options: {
  filePath: string;
  cipher: SecretCipher;
  read: () => unknown;
  write: (value: unknown) => void;
  collect: (value: unknown) => Array<{
    get: () => string | undefined;
    set: (next: string | undefined) => void;
  }>;
}): Promise<{ migrated: number; skipped: boolean }> {
  const { filePath, cipher, read, write, collect } = options;
  const value = read();
  const fields = collect(value);
  const plain = fields.filter((field) => {
    const current = field.get();
    return (
      typeof current === "string" &&
      current.length > 0 &&
      !isEncryptedSecret(current)
    );
  });
  // Never probe the system keychain when there is nothing to migrate: avoids
  // keychain prompts or errors on fresh profiles and OAuth-only profiles.
  if (!plain.length) return { migrated: 0, skipped: false };
  if (!(await cipher.available())) return { migrated: 0, skipped: true };
  const backup = `${filePath}.pre-encrypt.bak`;
  if (!existsSync(backup)) {
    writeFileSync(backup, readFileSync(filePath), { mode: 0o600 });
    chmodSync(backup, 0o600);
  }
  const encrypted: Array<{ field: (typeof plain)[number]; value: string }> = [];
  for (const field of plain) {
    const original = field.get()!;
    const result = encodeEncryptedSecret(await cipher.encrypt(original));
    const decoded = decodeEncryptedSecret(result)!;
    if ((await cipher.decrypt(decoded)) !== original)
      throw new Error("Credential encryption self check failed.");
    encrypted.push({ field, value: result });
  }
  const previous = encrypted.map(({ field }) => field.get());
  try {
    for (const { field, value: next } of encrypted) field.set(next);
    write(value);
    // Re-read and confirm the stored envelope still decrypts to the original.
    const reread = collect(read());
    for (let index = 0; index < encrypted.length; index++) {
      const entry = reread[plain.indexOf(plain[index]!)];
      const ciphertext = entry?.get();
      const encoded = ciphertext
        ? decodeEncryptedSecret(ciphertext)
        : undefined;
      if (!encoded || (await cipher.decrypt(encoded)) !== previous[index]) {
        throw new Error("Credential encryption round-trip check failed.");
      }
    }
  } catch (error) {
    for (let index = 0; index < encrypted.length; index++)
      encrypted[index]!.field.set(previous[index]);
    write(value);
    throw error;
  }
  return { migrated: encrypted.length, skipped: false };
}

import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
 * Encrypt a plaintext secret and verify it decrypts back to the original before
 * any caller writes it to disk. A keychain that encrypts but cannot decrypt
 * must never replace a readable credential with an undecryptable envelope.
 */
export async function encryptVerifiedSecret(
  cipher: SecretCipher,
  plain: string,
): Promise<string> {
  const encoded = encodeEncryptedSecret(await cipher.encrypt(plain));
  const decoded = decodeEncryptedSecret(encoded)!;
  if ((await cipher.decrypt(decoded)) !== plain)
    throw new Error("Credential encryption self check failed.");
  return encoded;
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
  const plain = fields
    .map((field, index) => ({ field, index }))
    .filter(({ field }) => {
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
  const encrypted: Array<{
    field: (typeof plain)[number]["field"];
    index: number;
    value: string;
  }> = [];
  for (const { field, index } of plain) {
    const original = field.get()!;
    const result = await encryptVerifiedSecret(cipher, original);
    encrypted.push({ field, index, value: result });
  }
  // Encrypt and self-check every key before touching the file; the temporary
  // plaintext backup below only covers the atomic swap itself.
  const backup = `${filePath}.pre-encrypt.bak`;
  if (!existsSync(backup)) {
    writeFileSync(backup, readFileSync(filePath), { mode: 0o600 });
    chmodSync(backup, 0o600);
  }
  const previous = encrypted.map(({ field }) => field.get());
  try {
    for (const { field, value: next } of encrypted) field.set(next);
    write(value);
    // Re-read and confirm the stored envelope still decrypts to the original.
    // Validate by original field position: filtered entries keep their index.
    const reread = collect(read());
    for (let position = 0; position < encrypted.length; position++) {
      const { index } = encrypted[position]!;
      const ciphertext = reread[index]?.get();
      const encoded = ciphertext
        ? decodeEncryptedSecret(ciphertext)
        : undefined;
      if (!encoded || (await cipher.decrypt(encoded)) !== previous[position]) {
        throw new Error("Credential encryption round-trip check failed.");
      }
    }
  } catch (error) {
    for (let position = 0; position < encrypted.length; position++)
      encrypted[position]!.field.set(previous[position]);
    try {
      write(value);
      rmSync(backup, { force: true });
    } catch {
      // Keep the backup when restoring the original file also failed.
    }
    throw error;
  }
  // The plaintext backup exists only for the duration of the atomic swap.
  // Remove it after the on-disk round-trip check succeeds.
  rmSync(backup, { force: true });
  return { migrated: encrypted.length, skipped: false };
}

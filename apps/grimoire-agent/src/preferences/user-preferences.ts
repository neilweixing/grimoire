import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { JsonFileStore } from "../shared/json-file-store.js";
import {
  cacheCleanupDaysSchema,
  permissionModeSchema,
  userPreferencesSchema,
  type UserPreferences,
} from "@grimoire/core";

export class UserPreferencesStore {
  private readonly store: JsonFileStore<Record<string, unknown>>;
  constructor(
    readonly path = join(homedir(), ".grimoire", "config", "preferences.json"),
  ) {
    this.store = new JsonFileStore<Record<string, unknown>>(path);
  }
  private read(): Record<string, unknown> {
    const value = this.store.read();
    if (value !== undefined) {
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Invalid user preferences file.");
      return value;
    }
    if (basename(dirname(this.path)) === "config") {
      const previous = join(dirname(dirname(this.path)), "preferences.json");
      if (existsSync(previous)) {
        const previousValue = JSON.parse(readFileSync(previous, "utf8"));
        if (
          !previousValue ||
          typeof previousValue !== "object" ||
          Array.isArray(previousValue)
        )
          throw new Error("Invalid legacy user preferences file.");
        this.write(previousValue);
        return previousValue;
      }
    }
    let legacy = join(dirname(this.path), "browser-settings.json");
    if (!existsSync(legacy) && basename(dirname(this.path)) === "config")
      legacy = join(dirname(dirname(this.path)), "browser-settings.json");
    if (!existsSync(legacy)) {
      this.store.clearCache();
      return {};
    }
    try {
      const value = JSON.parse(readFileSync(legacy, "utf8"));
      const migrated = {
        ignoreCertificateErrors: value?.ignoreCertificateErrors === true,
      };
      this.write(migrated);
      return migrated;
    } catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }
  private write(value: Record<string, unknown>) {
    this.store.write(value);
  }
  get(): UserPreferences {
    const stored = this.read();
    return {
      appearance: stored.appearance === "dark" ? "dark" : "light",
      language: stored.language === "en" ? "en" : "zh",
      ignoreCertificateErrors: stored.ignoreCertificateErrors === true,
      cacheCleanupDays:
        cacheCleanupDaysSchema.safeParse(stored.cacheCleanupDays).data ?? 7,
      defaultPermissionMode:
        permissionModeSchema.safeParse(stored.defaultPermissionMode).data ??
        "workspace",
    };
  }
  update(input: unknown): UserPreferences {
    const patch = userPreferencesSchema.partial().strict().parse(input);
    const stored = this.read();
    const next = { ...this.get(), ...patch };
    this.write({ ...stored, ...next });
    return next;
  }
}

import { z } from "zod";

export const appearanceSchema = z.enum(["light", "dark"]);
export const cacheCleanupDaysSchema = z.number().int().min(0).max(365);
export const userPreferencesSchema = z.object({
  appearance: appearanceSchema,
  language: z.enum(["zh", "en"]),
  ignoreCertificateErrors: z.boolean(),
  cacheCleanupDays: cacheCleanupDaysSchema,
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;

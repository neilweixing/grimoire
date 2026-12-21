import { chatEn, chatZh } from "./chat";
import { providersEn, providersZh } from "./providers";
import { workspaceEn, workspaceZh } from "./workspace";
import { browserEn, browserZh } from "./browser";
import { settingsEn, settingsZh } from "./settings";

export const en = {
  ...chatEn,
  ...providersEn,
  ...workspaceEn,
  ...browserEn,
  ...settingsEn,
};
export const zh: Record<keyof typeof en, string> = {
  ...chatZh,
  ...providersZh,
  ...workspaceZh,
  ...browserZh,
  ...settingsZh,
};
export type TranslationKey = keyof typeof en;

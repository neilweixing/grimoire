import { errorCodes, errorMessageFor, type ErrorCode } from "@grimoire/core";

export type { ErrorCode };
export const messages = errorCodes;

export function errorMessage(
  locale: string | undefined,
  key: ErrorCode,
): string {
  return errorMessageFor(locale, key);
}

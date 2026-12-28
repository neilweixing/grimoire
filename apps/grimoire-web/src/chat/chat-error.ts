export type FormattedChatError = {
  message: string;
  details?: string;
};

type Translator = (
  key: any,
  params?: Record<string, string | number>,
) => string;

const piHttpErrorPattern =
  /^Pi HTTP request failed:\s*(\d{3})(?:\s+[^—]+)?(?:\s*—\s*([\s\S]*))?$/;
const agentBusyPattern = /Agent is already processing/i;
const networkErrorPattern =
  /^(?:TypeError:\s*)?(?:Failed to fetch|Load failed|NetworkError)/i;
const genericServerMessage = "Pi request failed. Check the Agent service logs.";

function parseErrorBody(rawBody: string | undefined): {
  error?: string;
  code?: string;
} | null {
  if (!rawBody) return null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    return {
      ...(typeof record.error === "string" ? { error: record.error } : {}),
      ...(typeof record.code === "string" ? { code: record.code } : {}),
    };
  } catch {
    return null;
  }
}

export function formatChatError(
  raw: unknown,
  t: Translator,
): FormattedChatError {
  const text = (
    raw instanceof Error ? raw.message : typeof raw === "string" ? raw : ""
  ).trim();
  if (!text) return { message: t("requestFailed") };

  const httpMatch = piHttpErrorPattern.exec(text);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    const body = httpMatch[2]?.trim();
    const parsed = parseErrorBody(body);
    if (
      parsed?.code === "agent_busy" ||
      (parsed?.error && agentBusyPattern.test(parsed.error)) ||
      status === 409
    ) {
      return {
        message:
          parsed?.error && !agentBusyPattern.test(parsed.error)
            ? parsed.error
            : t("agentBusy"),
        details: text,
      };
    }
    if (parsed?.error) {
      if (parsed.error === genericServerMessage) {
        return { message: t("serviceRequestFailed"), details: text };
      }
      return status >= 500
        ? { message: parsed.error, details: text }
        : { message: parsed.error };
    }
    if (body && agentBusyPattern.test(body)) {
      return { message: t("agentBusy"), details: text };
    }
    return {
      message: status >= 500 ? t("serviceRequestFailed") : t("requestFailed"),
      details: text,
    };
  }

  if (agentBusyPattern.test(text)) {
    return { message: t("agentBusy"), details: text };
  }
  if (networkErrorPattern.test(text)) {
    return { message: t("networkError"), details: text };
  }
  if (text === genericServerMessage) {
    return { message: t("serviceRequestFailed"), details: text };
  }

  return { message: text };
}

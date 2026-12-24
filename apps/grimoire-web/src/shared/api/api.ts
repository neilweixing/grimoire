export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": document.documentElement.lang,
      ...init?.headers,
    },
  });
  if (response.status === 204) return undefined as T;
  const body = await readResponseBody(response);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? (body as { error?: unknown }).error
        : undefined;
    const detail =
      typeof message === "string" && message
        ? message
        : `Request failed (${response.status})`;
    if (
      body &&
      typeof body === "object" &&
      "code" in body &&
      typeof body.code === "string"
    )
      throw new ApiError(detail, body.code);
    throw new Error(detail);
  }
  return body as T;
}

async function readResponseBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") || "";
  const text = await response.text();
  if (!text) return undefined;
  const normalizedType = contentType.toLowerCase();
  const expectsJson = normalizedType.includes("json") || normalizedType === "";
  if (expectsJson) {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(
        `Invalid JSON response from the Agent (${response.status}).`,
      );
    }
  }
  // Non-JSON bodies (HTML error pages, plain text) must not raise a bare
  // SyntaxError from response.json(); callers rely on an actionable message.
  const trimmed = text.trim();
  if (response.ok) {
    throw new Error(
      trimmed && trimmed.length <= 200
        ? trimmed
        : `Unexpected non-JSON response from the Agent (${response.status}).`,
    );
  }
  throw new Error(
    trimmed && trimmed.length <= 200
      ? trimmed
      : `Request failed (${response.status})`,
  );
}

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
    throw new Error(
      typeof message === "string" && message
        ? message
        : `Request failed (${response.status})`,
    );
  }
  return body as T;
}

async function readResponseBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") || "";
  const text = await response.text();
  if (!text) return undefined;
  if (contentType.includes("json")) {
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
  if (response.ok) return undefined;
  const trimmed = text.trim();
  throw new Error(
    trimmed && trimmed.length <= 200
      ? trimmed
      : `Request failed (${response.status})`,
  );
}

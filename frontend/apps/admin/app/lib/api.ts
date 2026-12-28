export type ApiError = {
  error?: {
    code?: string;
    message?: string;
    details?: Record<string, string[]>;
    status?: number;
    request_id?: string;
  };
  message?: string;
};

export function extractApiError(
  err: unknown,
  fallback = "Request failed. Please try again.",
): { message: string; code?: string; requestId?: string } {
  if (!err || typeof err !== "object") {
    return { message: fallback };
  }
  const e = err as ApiError;
  const rawMsg = e.error?.message || e.message || fallback;
  // Never dump raw HTML 404/500 pages into the UI
  const message =
    typeof rawMsg === "string" && rawMsg.trim().startsWith("<")
      ? fallback
      : rawMsg;
  return {
    message,
    code: e.error?.code,
    requestId: e.error?.request_id,
  };
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );

  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(typeof FormData !== "undefined" && init.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...(token ? { "X-XSRF-TOKEN": token } : {}),
      ...(init.headers ?? {}),
    },
  });

  const requestId =
    response.headers.get("X-Request-Id") ??
    response.headers.get("x-request-id") ??
    undefined;

  const text = await response.text();
  let body: any = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = {
        error: {
          code: `HTTP_${response.status}`,
          message: `Request failed with status ${response.status}`,
          status: response.status,
          request_id: requestId,
        },
      };
    }
  }

  if (!response.ok) {
    const errObj = body && typeof body === "object" ? body : {};
    throw {
      ...errObj,
      error: {
        code: errObj?.error?.code ?? `HTTP_${response.status}`,
        message:
          errObj?.error?.message ??
          errObj?.message ??
          `Request failed with status ${response.status}`,
        details: errObj?.error?.details ?? errObj?.errors,
        status: response.status,
        request_id: errObj?.error?.request_id ?? requestId,
      },
    };
  }
  return body as T;
}

export async function warmCsrf(): Promise<void> {
  try {
    await fetch("/api/v1/auth/platform/me", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
  } catch {
    // ignore
  }
}

export function resolveConsolePath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const configuredOrigin = (process.env.NEXT_PUBLIC_CONSOLE_URL || "").trim().replace(/\/+$/, "");
  if (configuredOrigin) {
    return `${configuredOrigin}${normalized}`;
  }
  if (typeof window === "undefined") return normalized;
  const { hostname, port, protocol } = window.location;
  // In local dev, Admin runs on :3001 and Store Console runs on :3002 without Nginx
  if (port === "3001") {
    return `${protocol}//${hostname}:3002${normalized}`;
  }
  return normalized;
}

export function resolveStorefrontPath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  const configuredOrigin = (process.env.NEXT_PUBLIC_STOREFRONT_URL || "").trim().replace(/\/+$/, "");
  if (configuredOrigin) {
    return `${configuredOrigin}${normalized}`;
  }
  if (typeof window === "undefined") return normalized;
  const { hostname, port, protocol } = window.location;
  // In local dev, Admin runs on :3001 and Public Storefront runs on :3003 without Nginx
  if (port === "3001") {
    return `${protocol}//${hostname}:3003${normalized}`;
  }
  return normalized;
}

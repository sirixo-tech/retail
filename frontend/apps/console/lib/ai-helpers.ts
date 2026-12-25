export const UNLIMITED_CREDITS_THRESHOLD = 999999;

export function isUnlimitedAiCredits(
  creditsLeft?: number | null,
  unlimited?: boolean | null,
): boolean {
  if (unlimited === true) return true;
  if (typeof creditsLeft === "number" && (creditsLeft < 0 || creditsLeft >= UNLIMITED_CREDITS_THRESHOLD)) {
    return true;
  }
  return false;
}

export function formatAiCreditsLabel(
  creditsLeft?: number | null,
  unlimited?: boolean | null,
  options?: {
    suffix?: string;
    loading?: boolean;
    loadingText?: string;
    unavailableText?: string;
  },
): string {
  if (options?.loading) return options.loadingText ?? "Checking AI credits...";
  if (isUnlimitedAiCredits(creditsLeft, unlimited)) return "Unlimited";
  if (typeof creditsLeft === "number" && Number.isFinite(creditsLeft)) {
    const formatted = Math.max(0, Math.round(creditsLeft)).toLocaleString("en-IN");
    const suffix = options?.suffix ?? "credits left";
    return suffix ? `${formatted} ${suffix}` : formatted;
  }
  return options?.unavailableText ?? "AI credits unavailable";
}

export async function safeParseJson<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function extractApiError(body: unknown, status: number, fallback: string): string {
  if (body && typeof body === "object") {
    const rec = body as {
      error?: { message?: unknown };
      message?: unknown;
    };
    if (typeof rec.error?.message === "string" && rec.error.message.trim()) {
      return rec.error.message.trim();
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.trim();
    }
  }
  if (status >= 500) {
    return `${fallback} (server error ${status}).`;
  }
  return fallback;
}

export function readXsrfCookie(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

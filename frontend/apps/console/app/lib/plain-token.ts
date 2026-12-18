/** Show the shared daily token as 1, 2, 3 — never 001 or K-001. */
export function plainToken(
  tokenNumber?: number | string | null,
  displayToken?: string | null,
): string {
  if (tokenNumber != null && String(tokenNumber).trim() !== "") {
    const parsed = Number(String(tokenNumber).replace(/^K-/i, ""));
    if (!Number.isNaN(parsed) && parsed > 0) return String(parsed);
  }
  const raw = String(displayToken ?? "")
    .trim()
    .replace(/^#/, "")
    .replace(/^K-/i, "");
  if (/^\d+$/.test(raw)) {
    const parsed = parseInt(raw, 10);
    return parsed > 0 ? String(parsed) : "";
  }
  return raw;
}

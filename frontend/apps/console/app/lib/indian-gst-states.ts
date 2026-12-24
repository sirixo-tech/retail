export interface IndianGstState {
  code: string;
  alpha: string;
  name: string;
  label: string;
}

export const INDIAN_GST_STATES: readonly IndianGstState[] = [
  { code: "01", alpha: "JK", name: "Jammu & Kashmir", label: "01 - Jammu & Kashmir" },
  { code: "02", alpha: "HP", name: "Himachal Pradesh", label: "02 - Himachal Pradesh" },
  { code: "03", alpha: "PB", name: "Punjab", label: "03 - Punjab" },
  { code: "04", alpha: "CH", name: "Chandigarh", label: "04 - Chandigarh" },
  { code: "05", alpha: "UK", name: "Uttarakhand", label: "05 - Uttarakhand" },
  { code: "06", alpha: "HR", name: "Haryana", label: "06 - Haryana" },
  { code: "07", alpha: "DL", name: "Delhi", label: "07 - Delhi" },
  { code: "08", alpha: "RJ", name: "Rajasthan", label: "08 - Rajasthan" },
  { code: "09", alpha: "UP", name: "Uttar Pradesh", label: "09 - Uttar Pradesh" },
  { code: "10", alpha: "BR", name: "Bihar", label: "10 - Bihar" },
  { code: "11", alpha: "SK", name: "Sikkim", label: "11 - Sikkim" },
  { code: "12", alpha: "AR", name: "Arunachal Pradesh", label: "12 - Arunachal Pradesh" },
  { code: "13", alpha: "NL", name: "Nagaland", label: "13 - Nagaland" },
  { code: "14", alpha: "MN", name: "Manipur", label: "14 - Manipur" },
  { code: "15", alpha: "MZ", name: "Mizoram", label: "15 - Mizoram" },
  { code: "16", alpha: "TR", name: "Tripura", label: "16 - Tripura" },
  { code: "17", alpha: "ML", name: "Meghalaya", label: "17 - Meghalaya" },
  { code: "18", alpha: "AS", name: "Assam", label: "18 - Assam" },
  { code: "19", alpha: "WB", name: "West Bengal", label: "19 - West Bengal" },
  { code: "20", alpha: "JH", name: "Jharkhand", label: "20 - Jharkhand" },
  { code: "21", alpha: "OD", name: "Odisha", label: "21 - Odisha" },
  { code: "22", alpha: "CG", name: "Chhattisgarh", label: "22 - Chhattisgarh" },
  { code: "23", alpha: "MP", name: "Madhya Pradesh", label: "23 - Madhya Pradesh" },
  { code: "24", alpha: "GJ", name: "Gujarat", label: "24 - Gujarat" },
  { code: "26", alpha: "DN", name: "Dadra & Nagar Haveli and Daman & Diu", label: "26 - Dadra & Nagar Haveli and Daman & Diu" },
  { code: "27", alpha: "MH", name: "Maharashtra", label: "27 - Maharashtra" },
  { code: "29", alpha: "KA", name: "Karnataka", label: "29 - Karnataka" },
  { code: "30", alpha: "GA", name: "Goa", label: "30 - Goa" },
  { code: "31", alpha: "LD", name: "Lakshadweep", label: "31 - Lakshadweep" },
  { code: "32", alpha: "KL", name: "Kerala", label: "32 - Kerala" },
  { code: "33", alpha: "TN", name: "Tamil Nadu", label: "33 - Tamil Nadu" },
  { code: "34", alpha: "PY", name: "Puducherry", label: "34 - Puducherry" },
  { code: "35", alpha: "AN", name: "Andaman & Nicobar Islands", label: "35 - Andaman & Nicobar Islands" },
  { code: "36", alpha: "TS", name: "Telangana", label: "36 - Telangana" },
  { code: "37", alpha: "AP", name: "Andhra Pradesh", label: "37 - Andhra Pradesh" },
  { code: "38", alpha: "LA", name: "Ladakh", label: "38 - Ladakh" },
];

const EXTRA_ALIASES: Record<string, string> = {
  TG: "36",
  OR: "21",
  ORISSA: "21",
  UA: "05",
  UT: "05",
  DD: "26",
  DNHDD: "26",
  PONDICHERRY: "34",
  NCT: "07",
  "NEW DELHI": "07",
  BENGALURU: "29",
  BANGALORE: "29",
  HYDERABAD: "36",
  MUMBAI: "27",
  CHENNAI: "33",
  KOLKATA: "19",
};

/**
 * Normalize any GST state input ("29", "29 - Karnataka", "KA", "Karnataka", "TS", "TG")
 * to its canonical 2-digit Indian GST state code (e.g. "29", "36"), or "" if unrecognized.
 */
export function normalizeGstStateCode(raw?: string | null): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";

  const digitPrefix = trimmed.match(/^(\d{1,2})\b/);
  if (digitPrefix) {
    const padded = digitPrefix[1].padStart(2, "0");
    if (INDIAN_GST_STATES.some((s) => s.code === padded)) {
      return padded;
    }
  }

  const upper = trimmed.toUpperCase();
  if (EXTRA_ALIASES[upper]) return EXTRA_ALIASES[upper];

  const byAlpha = INDIAN_GST_STATES.find((s) => s.alpha === upper);
  if (byAlpha) return byAlpha.code;

  const byName = INDIAN_GST_STATES.find(
    (s) => s.name.toUpperCase() === upper || s.label.toUpperCase() === upper,
  );
  if (byName) return byName.code;

  return "";
}

/**
 * Convert any GST state input into the "29 - Karnataka" display label used in Settings -> Taxes & GST.
 */
export function formatGstStateLabel(raw?: string | null, fallback = "29 - Karnataka"): string {
  const code = normalizeGstStateCode(raw);
  if (code) {
    const match = INDIAN_GST_STATES.find((s) => s.code === code);
    if (match) return match.label;
  }
  const trimmed = String(raw ?? "").trim();
  return trimmed || fallback;
}

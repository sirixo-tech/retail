import React from "react";

// ISO/IEC 15417 Code-128B Symbol Pattern Table (Values 0..106)
export const CODE128_PATTERNS: readonly string[] = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232","2331112",
];

// GS1 restricted-circulation internal prefixes (20-22 reserved for scales; NEVER 890)
export const GS1_INTERNAL_PREFIXES = ["25", "26", "27", "28", "29"] as const;

export type LabelSizePreset = "50x25" | "38x25" | "100x50" | "a4_24";
export type BarcodeSymbology = "EAN13" | "CODE128";

export const LABEL_SETTINGS_STORAGE_KEY = "selfx-label-settings-v1";

export const LABEL_PRESETS: ReadonlyArray<{
  id: LabelSizePreset;
  name: string;
  note: string;
  widthMm: number;
  heightMm: number;
}> = [
  { id: "50x25", name: "50mm × 25mm", note: 'Standard 2" Thermal Roll', widthMm: 50, heightMm: 25 },
  { id: "38x25", name: "38mm × 25mm", note: "Compact Jewelry / FMCG", widthMm: 38, heightMm: 25 },
  { id: "100x50", name: "100mm × 50mm", note: "Shipping & Carton Label", widthMm: 100, heightMm: 50 },
  { id: "a4_24", name: "A4 (24-up: 3×8)", note: "Standard Sheet Sticker", widthMm: 63.5, heightMm: 34.2 },
];

export function computeEan13CheckDigit(twelveDigits: string): string {
  const digits = twelveDigits.replace(/\D/g, "").slice(0, 12).padEnd(12, "0");
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(digits[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code: string | null | undefined): boolean {
  const cleaned = String(code ?? "").trim();
  if (!/^\d{13}$/.test(cleaned)) return false;
  return computeEan13CheckDigit(cleaned.slice(0, 12)) === cleaned[12];
}

export function isLegacyGs1India890(code: string | null | undefined): boolean {
  const cleaned = String(code ?? "").trim();
  return /^890\d{10}$/.test(cleaned);
}

export function detectSymbology(code: string | null | undefined): "EAN13" | "EAN8" | "UPCA" | "CODE128" {
  const cleaned = String(code ?? "").trim();
  if (/^\d{13}$/.test(cleaned)) return "EAN13";
  if (/^\d{12}$/.test(cleaned)) return "UPCA";
  if (/^\d{8}$/.test(cleaned)) return "EAN8";
  return "CODE128";
}

export function generateValidEan13(preferredPrefix?: string): string {
  const validPrefix =
    preferredPrefix && (GS1_INTERNAL_PREFIXES as readonly string[]).includes(preferredPrefix.slice(0, 2))
      ? preferredPrefix.slice(0, 2)
      : GS1_INTERNAL_PREFIXES[Math.floor(Math.random() * GS1_INTERNAL_PREFIXES.length)] ?? "25";
  const body = String(Math.floor(1000000000 + Math.random() * 9000000000)).slice(0, 10);
  const base12 = validPrefix + body;
  return base12 + computeEan13CheckDigit(base12);
}

/**
 * Scanner-decodable ISO/IEC 15417 Code-128B SVG renderer.
 */
export function renderCode128Svg(rawCode: string, _width = 160, height = 45) {
  const code = (rawCode || "000000").trim();
  const codes: number[] = [104]; // Start Code B
  let checksum = 104;

  for (let i = 0; i < code.length; i++) {
    const ascii = code.charCodeAt(i);
    const val = ascii >= 32 && ascii <= 126 ? ascii - 32 : 16; // fallback to '0'
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  const bars: { x: number; w: number }[] = [];
  let curX = 10; // Quiet zone (10 modules)

  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym] ?? CODE128_PATTERNS[0]!;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push({ x: curX, w });
      }
      curX += w;
    }
  }
  curX += 10; // Trailing quiet zone

  return (
    <svg viewBox={`0 0 ${curX} ${height}`} className="w-full h-full" preserveAspectRatio="none">
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={2} width={b.w} height={height - 4} fill="#000000" />
      ))}
    </svg>
  );
}

/**
 * Scanner-decodable ISO/IEC 15417 Code-128B standalone SVG markup string for print popups.
 */
export function buildCode128SvgMarkup(rawCode: string, height = 52): string {
  const code = (rawCode || "000000").trim();
  const codes: number[] = [104]; // Start Code B
  let checksum = 104;

  for (let i = 0; i < code.length; i++) {
    const ascii = code.charCodeAt(i);
    const val = ascii >= 32 && ascii <= 126 ? ascii - 32 : 16;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  const rects: string[] = [];
  let curX = 10; // Left quiet zone (10 modules)

  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym] ?? CODE128_PATTERNS[0]!;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        rects.push(`<rect x="${curX}" y="0" width="${w}" height="${height}" fill="#000000" />`);
      }
      curX += w;
    }
  }
  curX += 10; // Right quiet zone (10 modules)

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${curX} ${height}" width="100%" height="${height}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" role="img" aria-label="Barcode ${code.replace(/"/g, "")}">${rects.join("")}</svg>`;
}

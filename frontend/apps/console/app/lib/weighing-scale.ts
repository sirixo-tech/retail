"use client";

export type ScaleLabelBarcodeType = "custom" | "ean13";
export type ScaleBarcodeCarries = "weight_grams" | "price";
export type ScaleUnitMode = "auto" | "kg" | "g";
export type ScaleParity = "none" | "even" | "odd";

export type WeighingScaleConfig = {
  enabled: boolean;
  barcodeType: ScaleLabelBarcodeType;
  pluDigits: 4 | 5 | 6;
  valueDigits: 4 | 5 | 6;
  barcodePrefix: string;
  barcodeCarries: ScaleBarcodeCarries;
  labelWidthMm: number;
  labelHeightMm: number;
  showStoreName: boolean;
  showPackedDateTime: boolean;
  autoPrintStable: boolean;
};

export type ScaleSerialConfig = {
  baudRate: number;
  parity: ScaleParity;
  dataBits: 7 | 8;
  scaleUnit: ScaleUnitMode;
  weightRequestCommand: string;
};

export const defaultWeighingScaleConfig: WeighingScaleConfig = {
  enabled: true,
  barcodeType: "custom",
  pluDigits: 5,
  valueDigits: 5,
  barcodePrefix: "1",
  barcodeCarries: "weight_grams",
  labelWidthMm: 50,
  labelHeightMm: 38,
  showStoreName: true,
  showPackedDateTime: true,
  autoPrintStable: false,
};

export const defaultScaleSerialConfig: ScaleSerialConfig = {
  baudRate: 9600,
  parity: "none",
  dataBits: 8,
  scaleUnit: "auto",
  weightRequestCommand: "",
};

export const SCALE_CONFIG_STORAGE_KEY = "selfx_weighing_scale_config_v1";
export const SCALE_SERIAL_STORAGE_KEY = "selfx_scale_serial_config_v1";

export function normalizeWeighingScaleConfig(
  raw?: Partial<WeighingScaleConfig> | null,
): WeighingScaleConfig {
  const merged: WeighingScaleConfig = {
    ...defaultWeighingScaleConfig,
    ...(raw ?? {}),
  };
  const cleanPrefix = (merged.barcodePrefix || "1").replace(/[^\d,\s]/g, "").trim() || "1";
  const pluD = merged.pluDigits === 4 || merged.pluDigits === 6 ? merged.pluDigits : 5;
  const valD = merged.valueDigits === 4 || merged.valueDigits === 6 ? merged.valueDigits : 5;
  return {
    enabled: merged.enabled ?? true,
    barcodeType: merged.barcodeType === "ean13" ? "ean13" : "custom",
    pluDigits: pluD,
    valueDigits: valD,
    barcodePrefix: cleanPrefix,
    barcodeCarries: merged.barcodeCarries === "price" ? "price" : "weight_grams",
    labelWidthMm: Math.max(20, Math.min(150, Number(merged.labelWidthMm) || 50)),
    labelHeightMm: Math.max(15, Math.min(150, Number(merged.labelHeightMm) || 38)),
    showStoreName: merged.showStoreName ?? true,
    showPackedDateTime: merged.showPackedDateTime ?? true,
    autoPrintStable: Boolean(merged.autoPrintStable),
  };
}

export function loadWeighingScaleConfig(): WeighingScaleConfig {
  if (typeof window === "undefined") return defaultWeighingScaleConfig;
  try {
    const raw = window.localStorage.getItem(SCALE_CONFIG_STORAGE_KEY);
    if (!raw) return defaultWeighingScaleConfig;
    return normalizeWeighingScaleConfig(JSON.parse(raw) as Partial<WeighingScaleConfig>);
  } catch {
    return defaultWeighingScaleConfig;
  }
}

export function saveWeighingScaleConfig(cfg: WeighingScaleConfig): void {
  if (typeof window === "undefined") return;
  const norm = normalizeWeighingScaleConfig(cfg);
  try {
    window.localStorage.setItem(SCALE_CONFIG_STORAGE_KEY, JSON.stringify(norm));
    window.dispatchEvent(new CustomEvent("selfx-scale-config-changed", { detail: norm }));
  } catch {
    // ignore quota errors
  }
}

export function loadScaleSerialConfig(): ScaleSerialConfig {
  if (typeof window === "undefined") return defaultScaleSerialConfig;
  try {
    const raw = window.localStorage.getItem(SCALE_SERIAL_STORAGE_KEY);
    if (!raw) return defaultScaleSerialConfig;
    const parsed = JSON.parse(raw) as Partial<ScaleSerialConfig>;
    return {
      baudRate: Number(parsed.baudRate) || 9600,
      parity: parsed.parity === "even" || parsed.parity === "odd" ? parsed.parity : "none",
      dataBits: parsed.dataBits === 7 ? 7 : 8,
      scaleUnit: parsed.scaleUnit === "kg" || parsed.scaleUnit === "g" ? parsed.scaleUnit : "auto",
      weightRequestCommand: typeof parsed.weightRequestCommand === "string" ? parsed.weightRequestCommand : "",
    };
  } catch {
    return defaultScaleSerialConfig;
  }
}

export function saveScaleSerialConfig(cfg: ScaleSerialConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SCALE_SERIAL_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

export function getPrimaryPrefix(prefixStr: string, fallback = "1"): string {
  const first = prefixStr
    .split(/[\s,]+/)
    .map((p) => p.replace(/\D/g, "").slice(0, 2))
    .find(Boolean);
  return first || fallback;
}

export function getEan13PluLength(prefix: string): number {
  const clean = prefix.replace(/\D/g, "").slice(0, 2) || "20";
  return Math.max(1, 12 - clean.length - 5);
}

export function computeEan13CheckDigit(digits12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = parseInt(digits12[i] || "0", 10);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code13: string): boolean {
  if (!/^\d{13}$/.test(code13)) return false;
  return computeEan13CheckDigit(code13.slice(0, 12)) === code13[12];
}

/**
 * Generates the exact barcode payload according to the tenant's configured format
 * (either Custom Code-128 e.g. 1PPPPPVVVVV, or EAN-13 with Mod-10 check digit).
 */
export function buildScaleBarcodeValue(
  pluRaw: string,
  skuFallback: string,
  weightKg: number,
  totalAmountPaise: number,
  cfg: WeighingScaleConfig,
): { code: string; symbology: "EAN13" | "CODE128" } {
  const prefix = getPrimaryPrefix(cfg.barcodePrefix, cfg.barcodeType === "ean13" ? "20" : "1");
  const numericPlu = (pluRaw || skuFallback || "1").replace(/\D/g, "") || "1";

  if (cfg.barcodeType === "ean13") {
    const pluLen = getEan13PluLength(prefix);
    const valLen = 5;
    const plu = numericPlu.slice(-pluLen).padStart(pluLen, "0");
    const rawVal =
      cfg.barcodeCarries === "price"
        ? Math.min(99999, Math.max(0, Math.round(totalAmountPaise)))
        : Math.min(99999, Math.max(1, Math.round(weightKg * 1000)));
    const valStr = String(rawVal).slice(-valLen).padStart(valLen, "0");
    const raw12 = `${prefix}${plu}${valStr}`;
    const check = computeEan13CheckDigit(raw12);
    return { code: `${raw12}${check}`, symbology: "EAN13" };
  }

  const pluLen = cfg.pluDigits;
  const valLen = cfg.valueDigits;
  const maxVal = Math.pow(10, valLen) - 1;
  const plu = numericPlu.slice(-pluLen).padStart(pluLen, "0");
  const rawVal =
    cfg.barcodeCarries === "price"
      ? Math.min(maxVal, Math.max(0, Math.round(totalAmountPaise)))
      : Math.min(maxVal, Math.max(1, Math.round(weightKg * 1000)));
  const valStr = String(rawVal).slice(-valLen).padStart(valLen, "0");
  return { code: `${prefix}${plu}${valStr}`, symbology: "CODE128" };
}

/**
 * Parses a scanned barcode from either an external scale (Essae, TVS, CAS, Mettler)
 * or a label printed from the SelfX POS Weighing Station.
 */
export function parseScaleBarcode(
  raw: string,
  cfg: WeighingScaleConfig = loadWeighingScaleConfig(),
): {
  sku: string;
  qty: number;
  isScale: boolean;
  pricePaise?: number;
  matchedFormat?: string;
} {
  const code = raw.trim();
  if (!/^\d{8,14}$/.test(code)) {
    return { sku: code, qty: 1, isScale: false };
  }

  const prefixes = cfg.barcodePrefix
    .split(/[\s,]+/)
    .map((p) => p.replace(/\D/g, "").slice(0, 2))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  if (prefixes.length === 0) prefixes.push("1", "20");

  // 1. Check configured barcode format first
  if (cfg.barcodeType === "custom") {
    for (const prefix of prefixes) {
      const expectedLen = prefix.length + cfg.pluDigits + cfg.valueDigits;
      if (code.length === expectedLen && code.startsWith(prefix)) {
        const plu = code.slice(prefix.length, prefix.length + cfg.pluDigits);
        const valStr = code.slice(prefix.length + cfg.pluDigits);
        const rawVal = parseInt(valStr, 10);
        if (cfg.barcodeCarries === "price") {
          return {
            sku: plu,
            qty: 1,
            pricePaise: rawVal,
            isScale: true,
            matchedFormat: "custom_price",
          };
        }
        const weightKg = rawVal > 0 ? rawVal / 1000 : 1;
        return {
          sku: plu,
          qty: Math.max(0.001, Number(weightKg.toFixed(3))),
          isScale: true,
          matchedFormat: "custom_weight",
        };
      }
    }
  } else if (cfg.barcodeType === "ean13" && code.length === 13) {
    for (const prefix of prefixes) {
      if (code.startsWith(prefix) && isValidEan13(code)) {
        const pluLen = getEan13PluLength(prefix);
        const plu = code.slice(prefix.length, prefix.length + pluLen);
        const rawVal = parseInt(code.slice(prefix.length + pluLen, 12), 10);
        if (cfg.barcodeCarries === "price") {
          return {
            sku: plu,
            qty: 1,
            pricePaise: rawVal,
            isScale: true,
            matchedFormat: "ean13_price",
          };
        }
        const weightKg = rawVal > 0 ? rawVal / 1000 : 1;
        return {
          sku: plu,
          qty: Math.max(0.001, Number(weightKg.toFixed(3))),
          isScale: true,
          matchedFormat: "ean13_weight",
        };
      }
    }
  }

  // 2. Fallback: GS1 restricted-circulation variable measure scale prefixes (02, 20-24, 12 or 13 digits).
  // Prefixes 25-29 are reserved for non-weighed internal store EAN-13 barcodes (Q0b).
  if ((code.length === 12 || code.length === 13) && /^(02|2[0-4])\d{10,11}$/.test(code)) {
    const prefix = code.slice(0, 2);
    const plu = code.slice(2, 7);
    const rawVal = parseInt(code.slice(7, 12), 10);
    if (prefix === "21" || prefix === "22") {
      return { sku: plu, qty: 1, pricePaise: rawVal, isScale: true, matchedFormat: "gs1_price" };
    }
    const weightKg = rawVal > 0 ? rawVal / 1000 : 1;
    return {
      sku: plu,
      qty: Math.max(0.001, Number(weightKg.toFixed(3))),
      isScale: true,
      matchedFormat: "gs1_weight",
    };
  }

  return { sku: code, qty: 1, isScale: false };
}

export function unescapeSerialCommand(cmd: string): string {
  return cmd
    .replace(/\\r/g, "\r")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
}

export function parseWeightFromSerialLine(line: string, unitMode: ScaleUnitMode): number | null {
  const clean = line.trim();
  if (!clean) return null;

  const explicitGrams = /\b(g|gm|gms|gram|grams)\b/i.test(clean) && !/\bkg\b/i.test(clean);
  const explicitKg = /\bkg\b/i.test(clean);

  const match = clean.match(/([+-]?\s*\d+(?:\.\d{1,4})?)/);
  if (!match || !match[1]) return null;
  const numeric = parseFloat(match[1].replace(/\s+/g, ""));
  if (!Number.isFinite(numeric) || numeric < 0) return null;

  if (unitMode === "g" || (unitMode === "auto" && explicitGrams)) {
    return Number((numeric / 1000).toFixed(3));
  }
  if (unitMode === "kg" || (unitMode === "auto" && explicitKg)) {
    return Number(numeric.toFixed(3));
  }
  // Auto-detect without explicit unit suffix: decimals mean kg; large integers > 50 usually grams unless scale only transmits integers
  if (match[1].includes(".")) {
    return Number(numeric.toFixed(3));
  }
  return Number((numeric / 1000).toFixed(3));
}

// ISO/IEC 15417 Code-128B Symbol Pattern Table (Values 0..106)
const CODE128_PATTERNS: readonly string[] = [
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

// EAN-13 Encoding Tables
const EAN_L = ["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
const EAN_G = ["0100111","0110011","0011011","0100001","0011101","0111001","0000101","0010001","0001001","0010111"];
const EAN_R = ["1110010","1100110","1101100","1000010","1011100","1001110","1010000","1000100","1001000","1110100"];
const EAN_PARITY = ["LLLLLL","LLGLGG","LLGGLG","LLGGGL","LGLLGG","LGGLLG","LGGGLL","LGLGLG","LGLGGL","LGGLGL"];

export function renderBarcodeSvgString(
  rawCode: string,
  symbology: "CODE128" | "EAN13",
  height = 46,
): string {
  if (symbology === "EAN13" && /^\d{13}$/.test(rawCode)) {
    const first = parseInt(rawCode[0]!, 10);
    const parity = EAN_PARITY[first] || "LLLLLL";
    let bits = "101"; // left guard
    for (let i = 1; i <= 6; i++) {
      const d = parseInt(rawCode[i]!, 10);
      bits += parity[i - 1] === "G" ? EAN_G[d] : EAN_L[d];
    }
    bits += "01010"; // center guard
    for (let i = 7; i <= 12; i++) {
      const d = parseInt(rawCode[i]!, 10);
      bits += EAN_R[d];
    }
    bits += "101"; // right guard

    const quiet = 9;
    const totalW = bits.length + quiet * 2;
    let rects = "";
    let i = 0;
    while (i < bits.length) {
      if (bits[i] === "1") {
        let w = 1;
        while (bits[i + w] === "1") w++;
        rects += `<rect x="${quiet + i}" y="2" width="${w}" height="${height - 4}" fill="#000000"/>`;
        i += w;
      } else {
        i++;
      }
    }
    return `<svg viewBox="0 0 ${totalW} ${height}" style="width:100%;height:${height}px;display:block" preserveAspectRatio="none">${rects}</svg>`;
  }

  // Fallback & Custom Length: Scanner-decodable ISO/IEC 15417 Code-128B
  const code = (rawCode || "000000").trim();
  const codes: number[] = [104];
  let checksum = 104;
  for (let i = 0; i < code.length; i++) {
    const ascii = code.charCodeAt(i);
    const val = ascii >= 32 && ascii <= 126 ? ascii - 32 : 16;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106);

  let rects = "";
  let curX = 10;
  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym] ?? CODE128_PATTERNS[0]!;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        rects += `<rect x="${curX}" y="2" width="${w}" height="${height - 4}" fill="#000000"/>`;
      }
      curX += w;
    }
  }
  curX += 10;
  return `<svg viewBox="0 0 ${curX} ${height}" style="width:100%;height:${height}px;display:block" preserveAspectRatio="none">${rects}</svg>`;
}

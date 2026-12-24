import { formatInr } from "@selfx/types";
import { DEFAULT_BRAND_CONFIG } from "@selfx/ui";
import type {
  ComboComponentDraft,
  Item,
  ProductImportSkippedRow,
  RetailProductType,
} from "./products-types";

export function normalizeProductType(item: Item): RetailProductType {
  const d = (item.details ?? {}) as Record<string, unknown>;
  const raw = String(d.type ?? d.product_type ?? "").trim().toLowerCase();

  if (raw === "service" || raw === "service product") return "Service";
  if (raw === "combo" || raw === "combo product" || raw === "combo / bundle") return "Combo";
  if (raw === "weighted" || raw === "weighted / loose" || d.sold_by === "weight") {
    return "Weighted";
  }
  if (raw === "variable" || raw === "variable product") return "Variable";
  if (Array.isArray(d.combo_components) && d.combo_components.length > 0) {
    return "Combo";
  }
  return "Single";
}

export function isServiceItem(item: Item): boolean {
  return normalizeProductType(item) === "Service";
}

export function isComboItem(item: Item): boolean {
  return normalizeProductType(item) === "Combo";
}

export function slugifyVariantToken(raw: string): string {
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 6);
  return cleaned || "VAR";
}

/**
 * Compute YYYY-MM-DD expiry date from manufacturing_date + shelf life (days | months | years).
 * Returns "" if inputs are incomplete or invalid.
 */
export function computeExpiryFromShelfLife(
  mfgDateIso: string,
  shelfLifeValue: string | number | null | undefined,
  shelfLifeUnit: string | null | undefined,
): string {
  const cleanMfg = (mfgDateIso || "").trim();
  const val = Number(shelfLifeValue);
  if (!cleanMfg || !/^\d{4}-\d{2}-\d{2}/.test(cleanMfg) || !Number.isFinite(val) || val <= 0) {
    return "";
  }
  const [y, m, d] = cleanMfg.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return "";
  const unit = (shelfLifeUnit || "days").toLowerCase();
  const intVal = Math.round(val);
  if (unit === "years" || unit === "year") {
    dt.setUTCFullYear(dt.getUTCFullYear() + intVal);
  } else if (unit === "months" || unit === "month") {
    dt.setUTCMonth(dt.getUTCMonth() + intVal);
  } else if (unit === "weeks" || unit === "week") {
    dt.setUTCDate(dt.getUTCDate() + intVal * 7);
  } else {
    dt.setUTCDate(dt.getUTCDate() + intVal);
  }
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function computeMaxBuildableCombos(
  components: ComboComponentDraft[],
): number | null {
  if (components.length === 0) return null;
  let minBuildable: number | null = null;
  for (const c of components) {
    if (c.track_stock === false) continue;
    const reqQty = Number(c.qty);
    if (!Number.isFinite(reqQty) || reqQty <= 0) continue;
    const onHand = Math.max(0, Number(c.on_hand ?? 0) || 0);
    const possible = Math.floor(onHand / reqQty);
    minBuildable = minBuildable === null ? possible : Math.min(minBuildable, possible);
  }
  return minBuildable;
}

export function getRecommendedFashionSizes(
  audience: "Man" | "Women" | "Kid" | "Unisex",
  category: string,
): {
  options: string[];
  defaults: string[];
  label: string;
  tryOnZone: "upper_body" | "lower_body" | "dress" | "outerwear";
} {
  const cat = category.toLowerCase();
  if (cat.includes("shoe") || cat.includes("footwear")) {
    if (audience === "Kid") {
      return {
        options: ["UK 8K", "UK 9K", "UK 10K", "UK 11K", "UK 12K", "UK 13K", "UK 1", "UK 2", "UK 3"],
        defaults: ["UK 10K", "UK 11K", "UK 12K", "UK 1"],
        label: "Kids UK Footwear Sizing",
        tryOnZone: "lower_body",
      };
    }
    if (audience === "Women") {
      return {
        options: ["UK 3", "UK 4", "UK 5", "UK 6", "UK 7", "UK 8", "UK 9"],
        defaults: ["UK 4", "UK 5", "UK 6", "UK 7"],
        label: "Women's UK Footwear Sizing",
        tryOnZone: "lower_body",
      };
    }
    return {
      options: ["UK 6", "UK 7", "UK 8", "UK 9", "UK 10", "UK 11", "UK 12"],
      defaults: ["UK 7", "UK 8", "UK 9", "UK 10"],
      label: "Men's / Unisex UK Footwear Sizing",
      tryOnZone: "lower_body",
    };
  }

  if (
    cat.includes("trouser") ||
    cat.includes("jean") ||
    cat.includes("denim") ||
    cat.includes("pant")
  ) {
    if (audience === "Kid") {
      return {
        options: ["2-3Y", "4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y", "14Y"],
        defaults: ["4-5Y", "6-7Y", "8-9Y", "10-11Y"],
        label: "Kids Age Waist Sizing",
        tryOnZone: "lower_body",
      };
    }
    if (audience === "Women") {
      return {
        options: ["24", "26", "28", "30", "32", "34", "36", "XS", "S", "M", "L", "XL"],
        defaults: ["26", "28", "30", "32"],
        label: "Women's Waist / Jeans Sizing",
        tryOnZone: "lower_body",
      };
    }
    return {
      options: ["28", "30", "32", "34", "36", "38", "40", "42"],
      defaults: ["30", "32", "34", "36"],
      label: "Men's / Unisex Waist Sizing (Inches)",
      tryOnZone: "lower_body",
    };
  }

  if (cat.includes("accessor")) {
    return {
      options: ["One Size", "Free Size", "S/M", "L/XL", "Adjustable"],
      defaults: ["One Size"],
      label: "Accessories Sizing",
      tryOnZone: "outerwear",
    };
  }

  if (audience === "Kid") {
    return {
      options: ["0-6M", "6-12M", "1-2Y", "2-3Y", "4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y", "14-15Y"],
      defaults: ["2-3Y", "4-5Y", "6-7Y", "8-9Y"],
      label: "Kids Age Apparel Sizing",
      tryOnZone: cat.includes("dress")
        ? "dress"
        : cat.includes("jacket") || cat.includes("outer")
          ? "outerwear"
          : "upper_body",
    };
  }

  if (cat.includes("ethnic") || cat.includes("saree")) {
    return {
      options: ["Free Size", "XS", "S", "M", "L", "XL", "XXL", "Unstitched"],
      defaults: ["S", "M", "L", "XL", "Free Size"],
      label: "Ethnic & Occasion Sizing",
      tryOnZone: "dress",
    };
  }

  const inferredZone: "upper_body" | "lower_body" | "dress" | "outerwear" = cat.includes("dress")
    ? "dress"
    : cat.includes("outer") || cat.includes("jacket") || cat.includes("blazer")
      ? "outerwear"
      : "upper_body";

  if (audience === "Women") {
    return {
      options: ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "Free Size"],
      defaults: ["XS", "S", "M", "L", "XL"],
      label: "Women's Apparel Sizing",
      tryOnZone: inferredZone,
    };
  }

  return {
    options: ["XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "Free Size"],
    defaults: ["S", "M", "L", "XL"],
    label: `${audience} Apparel Sizing`,
    tryOnZone: inferredZone,
  };
}

export function token() {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function randomCode(prefix = "") {
  const digits = Math.floor(10000000 + Math.random() * 90000000).toString();
  return prefix ? `${prefix}-${digits.slice(0, 5)}` : digits;
}

export function productBarcodeValue(item: Item): string {
  const d = (item.details ?? {}) as Record<string, unknown>;
  return String(d.predefined_barcode || item.barcode || item.sku || item.id);
}

export function escapeExportCsvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function downloadFailedProductRowsCsv(rows: ProductImportSkippedRow[]) {
  const header = ["row", "sku", "name", "reason"].join(",");
  const lines = rows.map((r) =>
    [r.row, r.sku, r.name, r.reason].map(escapeExportCsvCell).join(","),
  );
  const blob = new Blob([`\uFEFF${[header, ...lines].join("\n")}\n`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "failed-product-import-rows.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function parseCsvTextRfc4180(input: string): Record<string, string>[] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const firstNewline = text.indexOf("\n");
  const headerLine = firstNewline === -1 ? text : text.slice(0, firstNewline);
  const commaCount = (headerLine.match(/,/g) ?? []).length;
  const semiCount = (headerLine.match(/;/g) ?? []).length;
  const tabCount = (headerLine.match(/\t/g) ?? []).length;
  const delimiter =
    tabCount > commaCount && tabCount >= semiCount
      ? "\t"
      : semiCount > commaCount
        ? ";"
        : ",";

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((c) => c !== "")) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== "")) {
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = vals[idx] ?? "";
    });
    return obj;
  });
}

export function printThermalQuickLabelFrame(opts: {
  item: Item;
  labelSize: "50x25" | "38x25" | "100x50" | "a4_24";
  labelCopies: number;
  labelShowStore: boolean;
  labelShowPrice: boolean;
  storeName: string;
  brandAppName?: string;
}) {
  const {
    item,
    labelSize,
    labelCopies,
    labelShowStore,
    labelShowPrice,
    storeName,
    brandAppName,
  } = opts;
  const previewEl = document.getElementById("quick-label-svg-box");
  const svgHtml = previewEl ? previewEl.innerHTML : "";
  const dims =
    labelSize === "38x25"
      ? { w: "38mm", h: "25mm" }
      : labelSize === "100x50"
        ? { w: "100mm", h: "50mm" }
        : labelSize === "a4_24"
          ? { w: "65mm", h: "35mm" }
          : { w: "50mm", h: "25mm" };
  const codeText = productBarcodeValue(item);
  const priceText =
    labelShowPrice && item.selling_price_paise != null
      ? `MRP ${formatInr(item.selling_price_paise)}`
      : "";
  const resolvedStore = storeName || brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const cards = Array.from({ length: Math.max(1, labelCopies) })
    .map(
      () => `
        <div class="lbl">
          ${labelShowStore ? `<div class="store">${resolvedStore.replace(/</g, "&lt;")}</div>` : ""}
          <div class="name">${item.name.replace(/</g, "&lt;")}</div>
          <div class="svg">${svgHtml}</div>
          <div class="code">${codeText.replace(/</g, "&lt;")}</div>
          ${priceText ? `<div class="price">${priceText.replace(/</g, "&lt;")}</div>` : ""}
        </div>`,
    )
    .join("");

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }
  doc.open();
  doc.write(`<!doctype html><html><head><style>
      @page { size: ${dims.w} ${dims.h}; margin: 0; }
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #fff; }
      .lbl { width: ${dims.w}; height: ${dims.h}; box-sizing: border-box; padding: 2mm 3mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; page-break-after: always; break-after: page; overflow: hidden; }
      .store { font-size: 7pt; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: #475569; }
      .name { font-size: 9pt; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; margin: 1mm 0; }
      .svg { width: 88%; height: 8.5mm; display: flex; align-items: center; justify-content: center; }
      .svg svg { width: 100%; height: 100%; }
      .code { font-family: ui-monospace, monospace; font-size: 7.5pt; letter-spacing: .16em; margin-top: .5mm; }
      .price { font-size: 9pt; font-weight: 700; color: #0f172a; margin-top: .5mm; }
    </style></head><body>${cards}</body></html>`);
  doc.close();
  window.setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    window.setTimeout(() => {
      if (document.body.contains(iframe)) document.body.removeChild(iframe);
    }, 1000);
  }, 120);
}

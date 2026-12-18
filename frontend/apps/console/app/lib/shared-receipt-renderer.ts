/**
 * Single deterministic receipt renderer shared by `/printer-setup` Live Preview
 * and actual thermal/browser receipt printing — guaranteeing WYSIWYG parity
 * across 56mm, 58mm, 80mm, 112mm thermal rolls and A4 PDF invoices.
 */

export type PaperWidthMm = 56 | 58 | 80 | 112 | 210;

export type TemplateStyleId =
  | "standard_gst"
  | "compact"
  | "detailed_b2b"
  | "lean_packing_slip";

export interface ReceiptPreviewOrder {
  id: string;
  number: string;
  token?: string | number | null;
  channel: "pos" | "kiosk" | "online" | string;
  created_at: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  delivery_address?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  subtotal_paise: number;
  discount_paise?: number;
  tax_paise?: number;
  total_paise: number;
  note?: string | null;
  items: {
    name: string;
    qty: number;
    unit_price_paise: number;
    line_total_paise: number;
    sku?: string | null;
    hsn?: string | null;
    gst_pct?: number | null;
  }[];
}

export const SAMPLE_RECEIPT_ORDER: ReceiptPreviewOrder = {
  id: "sample",
  number: "ORD-20261208-0001",
  token: "12",
  channel: "pos",
  created_at: new Date().toISOString(),
  customer_name: "Walk-in Customer",
  payment_method: "UPI",
  payment_status: "Paid",
  subtotal_paise: 46000,
  discount_paise: 2000,
  tax_paise: 2200,
  total_paise: 46200,
  note: "Pack fragile items separately",
  items: [
    {
      name: "Organic Green Tea 250g",
      qty: 2,
      unit_price_paise: 18000,
      line_total_paise: 36000,
      sku: "TEA-250",
      hsn: "0902",
      gst_pct: 5,
    },
    {
      name: "Artisan Honey Jar 500g",
      qty: 1,
      unit_price_paise: 10000,
      line_total_paise: 10000,
      sku: "HNY-500",
      hsn: "0409",
      gst_pct: 5,
    },
  ],
};

export interface ReceiptRenderSettings {
  storeName: string;
  brandName?: string;
  storeAddress?: string;
  storePhone?: string;
  gstin?: string;
  fssai?: string;
  invoiceTitle?: string;
  returnPolicyText?: string;
  footerMessage?: string;
  paperWidthMm?: PaperWidthMm;
  paperWidth?: "56mm" | "58mm" | "80mm" | "112mm" | "A4" | "a4" | string;
  templateStyle?: TemplateStyleId | string;
  copyMode?: "customer" | "store_copy" | "packing_slip";
  printQueueToken?: boolean;
  counterStamp?: string;
  printServingChecklist?: boolean;
  showLogo?: boolean;
  logoUrl?: string | null;
  showLineItems?: boolean;
  showTaxBreakdown?: boolean;
  showOrderNote?: boolean;
  showSku?: boolean;
  showHsn?: boolean;
  showPaymentTender?: boolean;
  showFooterPolicy?: boolean;
}

export function normalizePaperWidthMm(raw?: number | string | null): PaperWidthMm {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 200) return 210;
    if (raw >= 100) return 112;
    if (raw === 56) return 56;
    if (raw <= 58) return 58;
    return 80;
  }
  const normalized = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) return 80;
  if (normalized === "a4" || normalized.includes("a4") || normalized.includes("210")) return 210;
  if (normalized.includes("112")) return 112;
  if (normalized.includes("56")) return 56;
  if (normalized.includes("58")) return 58;
  return 80;
}

export function paperWidthToPreviewPx(mm: PaperWidthMm): number {
  switch (mm) {
    case 56:
    case 58:
      return 248;
    case 112:
      return 440;
    case 210:
      return 520;
    case 80:
    default:
      return 332;
  }
}

export function paperWidthToPrintCss(mm: PaperWidthMm): { pageSize: string; contentWidth: string } {
  switch (mm) {
    case 56:
      return { pageSize: "56mm auto", contentWidth: "52mm" };
    case 58:
      return { pageSize: "58mm auto", contentWidth: "54mm" };
    case 112:
      return { pageSize: "112mm auto", contentWidth: "104mm" };
    case 210:
      return { pageSize: "A4 portrait", contentWidth: "190mm" };
    case 80:
    default:
      return { pageSize: "80mm auto", contentWidth: "76mm" };
  }
}

function fmtMoney(paise: number): string {
  return `₹${((paise || 0) / 100).toFixed(2)}`;
}

/**
 * Generates clean, self-contained HTML for BOTH live preview panel and thermal/A4 print output.
 */
export function renderReceiptHtml(
  order: ReceiptPreviewOrder,
  settings: ReceiptRenderSettings,
): string {
  const widthMm = normalizePaperWidthMm(settings.paperWidthMm ?? settings.paperWidth);
  const widthPx = paperWidthToPreviewPx(widthMm);
  const isCompact = widthMm <= 58 || settings.templateStyle === "compact";
  const isA4 = widthMm >= 200;
  const isLeanSlip =
    settings.copyMode === "packing_slip" ||
    settings.copyMode === "store_copy" ||
    settings.templateStyle === "lean_packing_slip";

  const showToken = settings.printQueueToken !== false && Boolean(order.token);
  const showSkuOrHsn = settings.showSku !== false || settings.showHsn === true;
  const showTax = isLeanSlip ? settings.showTaxBreakdown === true : settings.showTaxBreakdown !== false;
  const showPayment = isLeanSlip ? settings.showPaymentTender === true : settings.showPaymentTender !== false;
  const showFooter = isLeanSlip ? settings.showFooterPolicy === true : settings.showFooterPolicy !== false;
  const showLogo = isLeanSlip ? settings.showLogo === true : settings.showLogo !== false;

  const esc = (s: string) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const displayBrand = (settings.storeName || settings.brandName || "Retail Store").trim();
  const baseFontPx = isA4 ? 12.5 : isCompact ? 10.5 : 11.5;
  const totalQty = order.items.reduce((acc, it) => acc + (Number(it.qty) || 0), 0);

  const itemsHtml = order.items
    .map((it) => {
      const subParts: string[] = [];
      if (showSkuOrHsn && it.sku) subParts.push(`SKU: ${esc(it.sku)}`);
      if (showSkuOrHsn && it.hsn) subParts.push(`HSN: ${esc(it.hsn)}`);
      if (!isLeanSlip && showSkuOrHsn && it.gst_pct && it.gst_pct > 0) {
        subParts.push(`GST ${it.gst_pct}%`);
      }
      const checkPrefix = isLeanSlip && settings.printServingChecklist !== false ? "[ ] " : "";
      const rateMeta =
        !isLeanSlip && it.unit_price_paise > 0
          ? `<div style="font-size:10px;color:#555;">${it.qty} × ${fmtMoney(it.unit_price_paise)}</div>`
          : "";

      return `
      <tr>
        <td style="padding:4px 0;vertical-align:top;border-bottom:1px dashed #e2e8f0;">
          <div style="font-weight:600;">${checkPrefix}${it.qty}× ${esc(it.name)}</div>
          ${subParts.length > 0 ? `<div style="font-size:9.5px;color:#555;margin-top:1px;">${subParts.join(" · ")}</div>` : ""}
          ${rateMeta}
        </td>
        <td style="padding:4px 0 4px 6px;text-align:right;white-space:nowrap;vertical-align:top;border-bottom:1px dashed #e2e8f0;font-weight:600;">${fmtMoney(it.line_total_paise)}</td>
      </tr>`;
    })
    .join("");

  const headerTitle = isLeanSlip
    ? settings.invoiceTitle || "PACKING SLIP / STORE COPY"
    : settings.invoiceTitle || (isA4 ? "TAX INVOICE (A4)" : "TAX INVOICE");

  return `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:${isA4 ? 18 : 12}px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:${baseFontPx}px;color:#111;background:#fff;width:${widthPx}px;box-sizing:border-box;">
  <div style="text-align:center;border-bottom:1px dashed #999;padding-bottom:8px;margin-bottom:8px;">
    ${showLogo && settings.logoUrl ? `<img src="${esc(settings.logoUrl)}" alt="${esc(displayBrand)}" style="max-height:42px;max-width:140px;margin:0 auto 6px;display:block;object-fit:contain;" />` : ""}
    <div style="font-size:${isCompact ? 13 : 15}px;font-weight:700;text-transform:uppercase;letter-spacing:0.02em;">${esc(displayBrand)}</div>
    ${!isLeanSlip && settings.storeAddress ? `<div style="font-size:10.5px;color:#444;margin-top:2px;">${esc(settings.storeAddress)}</div>` : ""}
    ${!isLeanSlip && settings.storePhone ? `<div style="font-size:10.5px;color:#444;">Tel: ${esc(settings.storePhone)}</div>` : ""}
    ${!isLeanSlip && settings.gstin ? `<div style="font-size:10px;color:#333;font-weight:600;margin-top:2px;">GSTIN: ${esc(settings.gstin)}</div>` : ""}
    ${!isLeanSlip && settings.fssai ? `<div style="font-size:10px;color:#444;">FSSAI: ${esc(settings.fssai)}</div>` : ""}
  </div>

  <div style="text-align:center;font-weight:700;font-size:11px;letter-spacing:0.08em;text-transform:uppercase;border-bottom:1px dashed #999;padding-bottom:6px;margin-bottom:8px;">
    ${esc(headerTitle)}
  </div>

  ${
    isLeanSlip && settings.counterStamp
      ? `<div style="border:1.5px solid #111;padding:4px 6px;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;margin-bottom:8px;">${esc(settings.counterStamp)}</div>`
      : ""
  }

  ${
    showToken
      ? `<div style="background:#111;color:#fff;padding:5px 8px;text-align:center;margin-bottom:8px;">
          <div style="font-size:9px;letter-spacing:0.14em;text-transform:uppercase;opacity:0.85;">Order Token</div>
          <div style="font-size:16px;font-weight:700;">#${esc(String(order.token))}</div>
        </div>`
      : ""
  }

  <div style="font-size:10.5px;margin-bottom:8px;border-bottom:1px dashed #999;padding-bottom:6px;">
    <div style="display:flex;justify-content:space-between;gap:8px;"><span>Order: <strong>${esc(order.number)}</strong></span><span style="text-transform:uppercase;">${esc(order.channel)}</span></div>
    <div style="margin-top:2px;color:#444;">${esc(new Date(order.created_at).toLocaleString("en-IN"))}</div>
    ${order.customer_name ? `<div style="margin-top:2px;">Customer: ${esc(order.customer_name)}${order.customer_phone ? ` (${esc(order.customer_phone)})` : ""}</div>` : ""}
    ${order.delivery_address ? `<div style="margin-top:2px;color:#444;">Ship to: ${esc(order.delivery_address)}</div>` : ""}
  </div>

  ${settings.showOrderNote !== false && order.note ? `<div style="font-size:10.5px;background:#f8fafc;border:1px solid #cbd5e1;padding:4px 6px;margin-bottom:8px;">Note: ${esc(order.note)}</div>` : ""}

  ${
    settings.showLineItems !== false
      ? `<table style="width:100%;border-collapse:collapse;font-size:${baseFontPx}px;">
    <thead>
      <tr style="border-bottom:1.5px solid #111;">
        <th style="text-align:left;padding-bottom:4px;">Item</th>
        <th style="text-align:right;padding-bottom:4px;">Amount</th>
      </tr>
    </thead>
    <tbody>${itemsHtml}</tbody>
  </table>`
      : ""
  }

  <div style="border-top:1px dashed #999;margin-top:8px;padding-top:6px;font-size:11px;">
    ${
      isLeanSlip
        ? `<div style="display:flex;justify-content:space-between;font-weight:600;"><span>Items: ${order.items.length} · Total Qty: ${totalQty}</span><span>${fmtMoney(order.total_paise)}</span></div>`
        : `<div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${fmtMoney(order.subtotal_paise)}</span></div>
           ${order.discount_paise ? `<div style="display:flex;justify-content:space-between;"><span>Discount</span><span>-${fmtMoney(order.discount_paise)}</span></div>` : ""}
           ${showTax && order.tax_paise ? `<div style="display:flex;justify-content:space-between;"><span>Tax (GST)</span><span>${fmtMoney(order.tax_paise)}</span></div>` : ""}
           <div style="display:flex;justify-content:space-between;font-size:${isCompact ? 13 : 14}px;font-weight:700;margin-top:4px;border-top:1.5px solid #111;padding-top:4px;">
             <span>TOTAL</span><span>${fmtMoney(order.total_paise)}</span>
           </div>`
    }
    ${showPayment && order.payment_method ? `<div style="margin-top:4px;font-size:10.5px;color:#444;">Payment: ${esc(order.payment_method)} (${esc(order.payment_status || "Paid")})</div>` : ""}
  </div>

  ${
    showFooter
      ? `<div style="text-align:center;margin-top:10px;padding-top:8px;border-top:1px dashed #999;font-size:10.5px;color:#444;">
          ${settings.returnPolicyText ? `<div style="margin-bottom:4px;">${esc(settings.returnPolicyText)}</div>` : ""}
          <div style="font-weight:600;color:#111;">${esc(settings.footerMessage || "Thank you for shopping with us!")}</div>
        </div>`
      : ""
  }
</body>
</html>`;
}

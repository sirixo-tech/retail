"use client";

import { Printer, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export type ReceiptLine = {
  id?: string;
  name: string;
  qty: number | string;
  unit_price_paise?: number;
  total_paise?: number;
  line_total_paise?: number;
  tax_paise?: number;
  gst_pct?: number;
  tax_rate?: number;
  hsn?: string;
  sku?: string;
};

export type ReceiptPrinterSettings = {
  paperWidth?: "80mm" | "58mm" | string;
  paper_width?: "80mm" | "58mm" | string;
  paper_width_mm?: number;
  headerStoreName?: string;
  headerTagline?: string;
  headerAddress?: string;
  headerPhone?: string;
  headerGstin?: string;
  headerFssai?: string;
  headerDrugLic?: string;
  invoiceTitle?: string;
  returnPolicyText?: string;
  footerThankYou?: string;
  storeLogoUrl?: string;
};

export type ReceiptData = {
  number: string;
  token_number?: number | string | null;
  display_token?: string | null;
  store: string;
  business_name?: string;
  address?: string;
  support_phone?: string;
  city?: string;
  gstin?: string;
  fssai?: string;
  drug_license?: string;
  logo_url?: string | null;
  created_at: string;
  subtotal_paise?: number;
  discount_paise?: number;
  tax_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  cess_paise?: number;
  shipping_paise?: number;
  round_off_paise?: number;
  total_paise: number;
  tender_paise?: number;
  change_paise?: number;
  payment_method?: string;
  payment_status?: string;
  status?: string;
  order_type?: string;
  customer_name?: string;
  customer_phone?: string;
  qr_code?: string;
  stamp_text?: string;
  is_provisional?: boolean;
  lines: ReceiptLine[];
  footer?: string;
  printer_settings?: ReceiptPrinterSettings | null;
};

export function escHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function computeTokenNumber(
  orderNumber?: string,
  displayToken?: string | null,
  tokenNumber?: number | string | null,
): string {
  if (displayToken && String(displayToken).trim() !== "") {
    return String(displayToken).trim();
  }
  if (tokenNumber != null && String(tokenNumber).trim() !== "") {
    const parsed = Number(String(tokenNumber).replace(/^K-/i, ""));
    if (!isNaN(parsed) && parsed > 0) {
      return String(parsed);
    }
  }
  if (!orderNumber) return "";
  const digits = orderNumber.replace(/\D+/g, "");
  if (!digits) return "";
  const num = parseInt(digits.slice(-5), 10);
  return isNaN(num) || num === 0 ? "" : String(num);
}

function resolvePaperWidth(
  receipt: ReceiptData,
  explicit?: "80mm" | "58mm",
): "80mm" | "58mm" {
  if (explicit === "58mm" || explicit === "80mm") return explicit;
  const ps = receipt.printer_settings;
  if (ps?.paperWidth === "58mm" || ps?.paper_width === "58mm" || ps?.paper_width_mm === 58) {
    return "58mm";
  }
  return "80mm";
}

function formatPct(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export type GstBreakdownRow = {
  label: string;
  paise: number;
};

function sanitizeLogoUrl(raw?: string | null): string {
  const url = String(raw ?? "").trim();
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(url)) return url;
  return "";
}

function resolvePaymentStatusLabel(receipt: ReceiptData): string {
  if (receipt.is_provisional) return "Recorded Offline (Pending Sync)";
  const status = String(receipt.status ?? "").toLowerCase();
  if (status === "voided" || status === "void") return "Voided";
  if (status === "cancelled" || status === "rejected") return "Cancelled";
  const payStatus = String(receipt.payment_status ?? "").toLowerCase();
  if (payStatus === "unpaid" || payStatus === "pending" || payStatus === "awaiting_payment") {
    return "Payment Pending";
  }
  if (payStatus === "partial") return "Partially Paid";
  if (payStatus === "refunded") return "Refunded";
  const method = String(receipt.payment_method ?? "").toLowerCase();
  if (method === "cod" && payStatus !== "paid" && payStatus !== "captured") {
    return "Cash on Delivery";
  }
  return "Paid";
}

export function computeGstBreakdown(receipt: ReceiptData): {
  subtotalPaise: number;
  taxableBasePaise: number;
  discountAlreadyApplied: boolean;
  rows: GstBreakdownRow[];
} {
  let cgst = Math.max(0, Math.round(receipt.cgst_paise ?? 0));
  let sgst = Math.max(0, Math.round(receipt.sgst_paise ?? 0));
  let igst = Math.max(0, Math.round(receipt.igst_paise ?? 0));
  const cess = Math.max(0, Math.round(receipt.cess_paise ?? 0));

  if (cgst === 0 && sgst === 0 && igst === 0) {
    const lineTaxSum = (receipt.lines || []).reduce(
      (sum, l) => sum + Math.max(0, Math.round(l.tax_paise ?? 0)),
      0,
    );
    const totalTax = Math.max(0, Math.round(receipt.tax_paise ?? lineTaxSum) - cess);
    if (totalTax > 0) {
      cgst = Math.floor(totalTax / 2);
      sgst = totalTax - cgst;
    }
  }

  const totalTaxPaise = cgst + sgst + igst + cess;
  const discountPaise = Math.max(0, Math.round(receipt.discount_paise ?? 0));
  const shippingPaise = Math.max(0, Math.round(receipt.shipping_paise ?? 0));
  const roundOffPaise = Math.round(receipt.round_off_paise ?? 0);
  const totalPaise = Math.max(0, Math.round(receipt.total_paise ?? 0));

  const subtotalPaise =
    receipt.subtotal_paise != null
      ? Math.max(0, Math.round(receipt.subtotal_paise))
      : Math.max(0, totalPaise - totalTaxPaise - shippingPaise - roundOffPaise);

  // HIGH-09: Backend `sales.subtotal_paise` is already net taxable value (post pre-tax discount).
  // Detect whether `subtotal_paise` is already discounted so we NEVER double-subtract `discount_paise`.
  const diffIfNet = Math.abs(subtotalPaise + totalTaxPaise + shippingPaise + roundOffPaise - totalPaise);
  const diffIfGross = Math.abs(
    subtotalPaise - discountPaise + totalTaxPaise + shippingPaise + roundOffPaise - totalPaise,
  );
  const discountAlreadyApplied =
    discountPaise > 0 && (receipt.subtotal_paise == null || diffIfNet <= diffIfGross);

  const taxableBasePaise = discountAlreadyApplied
    ? subtotalPaise
    : Math.max(0, subtotalPaise - discountPaise);

  const explicitRates = Array.from(
    new Set(
      (receipt.lines || [])
        .map((l) => {
          const r = l.gst_pct ?? l.tax_rate;
          return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : null;
        })
        .filter((r): r is number => r !== null),
    ),
  );
  const uniformLineRate = explicitRates.length === 1 ? explicitRates[0] : null;

  const rateSuffix = (componentPaise: number, isFullRate: boolean): string => {
    if (uniformLineRate !== null) {
      const pct = isFullRate ? uniformLineRate : uniformLineRate / 2;
      return ` (${formatPct(pct)}%)`;
    }
    if (explicitRates.length > 1) {
      return "";
    }
    if (taxableBasePaise > 0 && componentPaise > 0) {
      const effectivePct = (componentPaise / taxableBasePaise) * 100;
      if (effectivePct > 0.05 && effectivePct <= 50) {
        return ` (${formatPct(effectivePct)}%)`;
      }
    }
    return "";
  };

  const rows: GstBreakdownRow[] = [];
  if (cgst > 0) {
    rows.push({ label: `CGST${rateSuffix(cgst, false)}`, paise: cgst });
  }
  if (sgst > 0) {
    rows.push({ label: `SGST${rateSuffix(sgst, false)}`, paise: sgst });
  }
  if (igst > 0) {
    rows.push({ label: `IGST${rateSuffix(igst, true)}`, paise: igst });
  }
  if (cess > 0) {
    rows.push({ label: "Cess", paise: cess });
  }

  return { subtotalPaise, taxableBasePaise, discountAlreadyApplied, rows };
}

function resolveReceiptMeta(receipt: ReceiptData) {
  const ps = receipt.printer_settings ?? undefined;
  return {
    storeName: ps?.headerStoreName?.trim() || receipt.store || receipt.business_name || "Retail Store",
    tagline: ps?.headerTagline?.trim() || "",
    address: ps?.headerAddress?.trim() || receipt.address || receipt.city || "",
    phone: ps?.headerPhone?.trim() || receipt.support_phone || "",
    gstin: receipt.gstin?.trim() || ps?.headerGstin?.trim() || "",
    fssai: receipt.fssai?.trim() || ps?.headerFssai?.trim() || "",
    drugLic: receipt.drug_license?.trim() || ps?.headerDrugLic?.trim() || "",
    invoiceTitle: ps?.invoiceTitle?.trim() || "",
    returnPolicy: ps?.returnPolicyText?.trim() || "",
    footerThankYou: ps?.footerThankYou?.trim() || receipt.footer || "THANK YOU FOR YOUR ORDER!",
    logoUrl: sanitizeLogoUrl(ps?.storeLogoUrl?.trim() || receipt.logo_url || ""),
  };
}

export function printThermalReceipt(
  receipt: ReceiptData,
  paperWidthOrOpts?: "80mm" | "58mm" | { paperWidth?: "80mm" | "58mm"; qrDataUrl?: string },
) {
  const opts =
    typeof paperWidthOrOpts === "string"
      ? { paperWidth: paperWidthOrOpts }
      : (paperWidthOrOpts ?? {});
  const paperWidth = resolvePaperWidth(receipt, opts.paperWidth);
  const printableWidth = paperWidth === "58mm" ? "54mm" : "76mm";
  const pageMargin = paperWidth === "58mm" ? "2mm" : "3mm";
  const baseFontSize = paperWidth === "58mm" ? "10.5px" : "12px";

  const popup = window.open("", "_blank", "width=380,height=680");
  if (!popup) return;
  try {
    popup.opener = null;
  } catch {
    // Ignore cross-origin opener restrictions
  }

  const meta = resolveReceiptMeta(receipt);
  const tokenNum = computeTokenNumber(receipt.number, receipt.display_token, receipt.token_number);
  const formattedDate = new Date(receipt.created_at).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  const { subtotalPaise, discountAlreadyApplied, rows: gstRows } = computeGstBreakdown(receipt);
  const paymentStatusLabel = resolvePaymentStatusLabel(receipt);

  const writeHtml = (qrImgDataUrl: string) => {
    const linesHtml = (receipt.lines || [])
      .map((line) => {
        const lineTotal = line.line_total_paise ?? line.total_paise ?? 0;
        const qtyNum = Number(line.qty) || 1;
        const unitPrice =
          line.unit_price_paise ?? (qtyNum > 0 ? Math.round(lineTotal / qtyNum) : lineTotal);
        const hsnSku = [
          line.hsn ? `HSN: ${escHtml(line.hsn)}` : "",
          line.sku ? `SKU: ${escHtml(line.sku)}` : "",
        ]
          .filter(Boolean)
          .join(" · ");

        return `
          <tr>
            <td style="padding: 4px 0; vertical-align: top;">
              <div style="font-weight: 600;">${escHtml(line.qty)}x ${escHtml(line.name)}</div>
              <div style="font-size: 10px; color: #64748b;">@ ${(unitPrice / 100).toFixed(2)} each${hsnSku ? ` · ${hsnSku}` : ""}</div>
            </td>
            <td style="text-align: right; vertical-align: top; font-variant-numeric: tabular-nums; font-weight: 600; padding: 4px 0;">
              ${(lineTotal / 100).toFixed(2)}
            </td>
          </tr>
        `;
      })
      .join("");

    const taxRowsHtml: string[] = gstRows.map(
      (r) => `
        <div style="display:flex; justify-content:space-between; margin:2px 0;">
          <span>${escHtml(r.label)}</span>
          <span>${(r.paise / 100).toFixed(2)}</span>
        </div>
      `,
    );

    if ((receipt.discount_paise ?? 0) > 0) {
      const discPaise = receipt.discount_paise ?? 0;
      taxRowsHtml.push(`
        <div style="display:flex; justify-content:space-between; margin:2px 0;">
          <span>${discountAlreadyApplied ? "Discount (Applied)" : "Discount"}</span>
          <span>${discountAlreadyApplied ? "" : "-"}${(discPaise / 100).toFixed(2)}</span>
        </div>
      `);
    }

    if ((receipt.shipping_paise ?? 0) > 0) {
      taxRowsHtml.push(`
        <div style="display:flex; justify-content:space-between; margin:2px 0;">
          <span>Shipping / Delivery</span>
          <span>+${((receipt.shipping_paise ?? 0) / 100).toFixed(2)}</span>
        </div>
      `);
    }

    if ((receipt.round_off_paise ?? 0) !== 0) {
      const ro = receipt.round_off_paise ?? 0;
      taxRowsHtml.push(`
        <div style="display:flex; justify-content:space-between; margin:2px 0;">
          <span>Round Off</span>
          <span>${ro > 0 ? "+" : ""}${(ro / 100).toFixed(2)}</span>
        </div>
      `);
    }

    const statutoryParts = [
      meta.gstin ? `GSTIN: ${escHtml(meta.gstin)}` : "",
      meta.fssai ? `FSSAI: ${escHtml(meta.fssai)}` : "",
      meta.drugLic ? `DL: ${escHtml(meta.drugLic)}` : "",
    ].filter(Boolean);

    const qrBlockHtml = qrImgDataUrl
      ? `
        <div class="center" style="margin: 8px 0;">
          <img src="${escHtml(qrImgDataUrl)}" alt="Receipt QR" style="width: ${paperWidth === "58mm" ? "96px" : "116px"}; height: ${paperWidth === "58mm" ? "96px" : "116px"}; display: inline-block;" />
        </div>
      `
      : "";

    const stampHtml = receipt.stamp_text
      ? `<div class="center" style="margin: 6px 0; padding: 4px 6px; border: 1.5px solid #0f172a; font-size: 10.5px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase;">${escHtml(receipt.stamp_text)}</div>`
      : "";

    const provisionalBannerHtml = receipt.is_provisional
      ? `<div class="center" style="margin: 0 0 6px; padding: 4px 6px; border: 1.5px dashed #0f172a; font-size: 11px; font-weight: 700; letter-spacing: 0.6px;">OFFLINE PROVISIONAL BILL</div>`
      : "";

    popup.document.open();
    popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt - ${escHtml(receipt.number)}</title>
  <style>
    @page { size: ${paperWidth} auto; margin: ${pageMargin}; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      width: ${printableWidth};
      margin: 0 auto;
      color: #0f172a;
      font-size: ${baseFontSize};
      line-height: 1.35;
    }
    .center { text-align: center; }
    .muted { color: #475569; font-size: 10.5px; }
    .dashed { border-top: 1px dashed #94a3b8; margin: 7px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    .bold { font-weight: 600; }
  </style>
</head>
<body>
  ${provisionalBannerHtml}
  <div class="center">
    ${meta.logoUrl ? `<img src="${escHtml(meta.logoUrl)}" alt="" style="max-height: 36px; max-width: 120px; object-fit: contain; margin: 0 auto 4px; display: block;" />` : ""}
    <div style="font-size: ${paperWidth === "58mm" ? "13.5px" : "15px"}; font-weight: 700; letter-spacing: 0.4px;">${escHtml(meta.storeName)}</div>
    ${meta.tagline ? `<div class="muted">${escHtml(meta.tagline)}</div>` : ""}
    ${meta.address ? `<div class="muted">${escHtml(meta.address)}</div>` : ""}
    ${meta.phone ? `<div class="muted">Ph: ${escHtml(meta.phone)}</div>` : ""}
    ${statutoryParts.length > 0 ? `<div class="muted" style="font-weight:600;">${statutoryParts.join(" · ")}</div>` : ""}
    ${meta.invoiceTitle ? `<div style="font-size: 11.5px; font-weight: 700; margin-top: 4px; letter-spacing: 0.5px;">${escHtml(meta.invoiceTitle)}</div>` : ""}
    ${tokenNum ? `<div style="font-size: 13px; font-weight: 700; margin: 5px 0 2px;">TOKEN #${escHtml(tokenNum)}</div>` : ""}
    <div class="muted">Bill No: ${escHtml(receipt.number)}</div>
    <div class="muted">${escHtml(receipt.order_type || "In-Store")}</div>
    <div class="muted">Date: ${escHtml(formattedDate)}</div>
    ${receipt.customer_name || receipt.customer_phone ? `<div class="muted">Customer: ${escHtml(receipt.customer_name || "Guest")}${receipt.customer_phone ? ` (${escHtml(receipt.customer_phone)})` : ""}</div>` : ""}
  </div>
  ${stampHtml}
  <div class="dashed"></div>
  <div style="display: flex; justify-content: space-between; font-weight: 600; font-size: 10.5px;">
    <span>Item</span>
    <span>Amount</span>
  </div>
  <table>${linesHtml}</table>
  <div class="dashed"></div>
  <div style="font-size: 11px; color: #334155;">
    <div style="display:flex; justify-content:space-between; margin:2px 0;">
      <span>Subtotal</span>
      <span>${(subtotalPaise / 100).toFixed(2)}</span>
    </div>
    ${taxRowsHtml.join("")}
  </div>
  <div class="dashed"></div>
  <div style="display:flex; justify-content:space-between; font-size: ${paperWidth === "58mm" ? "13px" : "14px"}; font-weight: 700;">
    <span>TOTAL</span>
    <span>${(receipt.total_paise / 100).toFixed(2)}</span>
  </div>
  <div class="center" style="margin-top: 7px; font-size: 10.5px;">
    <div class="bold">${escHtml(paymentStatusLabel)}</div>
    <div class="muted">Method: ${escHtml((receipt.payment_method || "Cash").replaceAll("_", " "))}</div>
  </div>
  ${qrBlockHtml}
  ${meta.returnPolicy ? `<div class="center muted" style="font-size: 9.5px; margin-top: 6px;">${escHtml(meta.returnPolicy)}</div>` : ""}
  <div class="center muted" style="font-size: 10px; margin-top: 6px; letter-spacing: 0.4px; font-weight: 600;">
    ${escHtml(meta.footerThankYou)}
  </div>
  <script>
    window.onload = function() {
      window.focus();
      window.print();
    };
  </script>
</body>
</html>`);
    popup.document.close();
  };

  if (opts.qrDataUrl) {
    writeHtml(opts.qrDataUrl);
    return;
  }

  const qrPayload = receipt.qr_code || receipt.number || "";
  if (!qrPayload) {
    writeHtml("");
    return;
  }

  QRCode.toDataURL(qrPayload, {
    width: 140,
    margin: 1,
    color: { dark: "#0f172a", light: "#ffffff" },
  })
    .then((url) => writeHtml(url))
    .catch(() => writeHtml(""));
}

export function ReceiptModal({
  isOpen,
  onClose,
  data,
  orderType = "In-Store",
  paperWidth,
  loading = false,
}: {
  isOpen: boolean;
  onClose: () => void;
  data: ReceiptData | null;
  orderType?: string;
  paperWidth?: "80mm" | "58mm";
  loading?: boolean;
}) {
  const [qrUrl, setQrUrl] = useState<string>("");

  useEffect(() => {
    if (!isOpen || !data) {
      setQrUrl("");
      return;
    }
    let isCancelled = false;
    QRCode.toDataURL(data.qr_code || data.number, {
      width: 140,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => {
        if (!isCancelled) setQrUrl(url);
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
    };
  }, [isOpen, data]);

  if (!isOpen) return null;

  const tokenNum = computeTokenNumber(data?.number, data?.display_token, data?.token_number);
  const meta = data ? resolveReceiptMeta(data) : null;
  const effectivePaperWidth = data ? resolvePaperWidth(data, paperWidth) : (paperWidth ?? "80mm");
  const breakdown = data
    ? computeGstBreakdown(data)
    : { subtotalPaise: 0, taxableBasePaise: 0, discountAlreadyApplied: false, rows: [] };
  const modalPaymentStatusLabel = data ? resolvePaymentStatusLabel(data) : "Paid";

  const formattedDate = data?.created_at
    ? new Date(data.created_at).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : "";

  const statutoryLine = meta
    ? [
        meta.gstin ? `GSTIN: ${meta.gstin}` : "",
        meta.fssai ? `FSSAI: ${meta.fssai}` : "",
        meta.drugLic ? `DL: ${meta.drugLic}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        className={`flex w-full flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl max-h-[92vh] ${
          effectivePaperWidth === "58mm" ? "max-w-[290px]" : "max-w-[350px]"
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line bg-surface px-5 py-3.5">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-ink">
              {tokenNum ? `Token #${tokenNum}` : data?.number || "Receipt"}
            </h3>
            <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted">
              {effectivePaperWidth}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100"
            aria-label="Close receipt"
          >
            <X size={15} strokeWidth={2.5} />
          </button>
        </div>

        {/* Receipt Content */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-center text-xs font-semibold text-muted">
            <span className="mb-2 block">Loading bill receipt...</span>
          </div>
        ) : data && meta ? (
          <div className="flex-1 overflow-y-auto px-6 py-4 text-center font-sans text-ink">
            {data.is_provisional ? (
              <div className="mb-2.5 rounded-lg border border-dashed border-amber-400 bg-amber-50 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-amber-800">
                Offline Provisional Bill
              </div>
            ) : null}

            {meta.logoUrl ? (
              <div className="mb-2 flex justify-center">
                <img
                  src={meta.logoUrl}
                  alt={meta.storeName}
                  className="max-h-10 max-w-[120px] object-contain"
                />
              </div>
            ) : null}

            {/* Store Name & Location */}
            <h4 className="text-[15px] font-semibold tracking-wide text-ink">
              {meta.storeName}
            </h4>
            {meta.tagline ? (
              <p className="mt-0.5 text-[10.5px] text-muted">{meta.tagline}</p>
            ) : null}
            {meta.address ? (
              <p className="mt-0.5 text-[10.5px] font-medium uppercase tracking-wider text-muted">
                {meta.address}
              </p>
            ) : null}
            {meta.phone ? (
              <p className="text-[10.5px] text-muted">Ph: {meta.phone}</p>
            ) : null}
            {statutoryLine ? (
              <p className="mt-0.5 text-[10px] font-semibold text-muted">{statutoryLine}</p>
            ) : null}

            {meta.invoiceTitle ? (
              <p className="mt-2 text-[11px] font-bold uppercase tracking-wider text-ink">
                {meta.invoiceTitle}
              </p>
            ) : null}

            {/* Token & Metadata */}
            <div className="my-2.5 space-y-0.5">
              {tokenNum ? (
                <span className="inline-block text-[13px] font-semibold tracking-wider text-ink">
                  TOKEN #{tokenNum}
                </span>
              ) : null}
              <p className="text-[11px] text-muted">Bill No: {data.number}</p>
              <p className="text-[11px] text-muted capitalize">{data.order_type || orderType}</p>
              <p className="text-[11px] text-muted">Date: {formattedDate}</p>
              {data.customer_name || data.customer_phone ? (
                <p className="text-[11px] text-muted">
                  Customer: {data.customer_name || "Guest"}
                  {data.customer_phone ? ` (${data.customer_phone})` : ""}
                </p>
              ) : null}
            </div>

            {data.stamp_text ? (
              <div className="my-2 rounded-lg border border-ink px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wide text-ink">
                {data.stamp_text}
              </div>
            ) : null}

            {/* Dashed line */}
            <div className="my-2.5 border-t border-dashed border-line" />

            {/* Items Header */}
            <div className="flex justify-between py-1 text-[11px] font-semibold text-ink">
              <span>Item</span>
              <span>Amount</span>
            </div>

            {/* Items Lines */}
            <div className="space-y-2 py-1 text-left text-[12px]">
              {data.lines.map((line, idx) => {
                const lineTotal = line.line_total_paise ?? line.total_paise ?? 0;
                const qtyNum = Number(line.qty) || 1;
                const unitPrice =
                  line.unit_price_paise ??
                  (qtyNum > 0 ? Math.round(lineTotal / qtyNum) : lineTotal);

                return (
                  <div key={line.id || idx}>
                    <div className="flex justify-between font-medium text-ink">
                      <span>
                        {line.qty}x {line.name}
                      </span>
                      <span className="tabular-nums font-semibold">
                        {(lineTotal / 100).toFixed(2)}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted">
                      @ {(unitPrice / 100).toFixed(2)} each
                      {line.hsn ? ` · HSN: ${line.hsn}` : ""}
                      {line.sku ? ` · SKU: ${line.sku}` : ""}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dashed line */}
            <div className="my-2.5 border-t border-dashed border-line" />

            {/* Totals Breakdown */}
            <div className="space-y-1 text-[11.5px] text-muted">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums font-medium">
                  {(breakdown.subtotalPaise / 100).toFixed(2)}
                </span>
              </div>
              {breakdown.rows.map((row) => (
                <div key={row.label} className="flex justify-between">
                  <span>{row.label}</span>
                  <span className="tabular-nums font-medium">
                    {(row.paise / 100).toFixed(2)}
                  </span>
                </div>
              ))}
              {(data.discount_paise ?? 0) > 0 ? (
                <div className="flex justify-between text-emerald-600">
                  <span>{breakdown.discountAlreadyApplied ? "Discount (Applied)" : "Discount"}</span>
                  <span className="tabular-nums font-medium">
                    {breakdown.discountAlreadyApplied ? "" : "-"}
                    {((data.discount_paise ?? 0) / 100).toFixed(2)}
                  </span>
                </div>
              ) : null}
              {(data.shipping_paise ?? 0) > 0 ? (
                <div className="flex justify-between">
                  <span>Shipping / Delivery</span>
                  <span className="tabular-nums font-medium">
                    +{((data.shipping_paise ?? 0) / 100).toFixed(2)}
                  </span>
                </div>
              ) : null}
              {(data.round_off_paise ?? 0) !== 0 ? (
                <div className="flex justify-between">
                  <span>Round Off</span>
                  <span className="tabular-nums font-medium">
                    {(data.round_off_paise ?? 0) > 0 ? "+" : ""}
                    {((data.round_off_paise ?? 0) / 100).toFixed(2)}
                  </span>
                </div>
              ) : null}
            </div>

            {/* Grand Total */}
            <div className="my-2.5 flex justify-between border-t border-dashed border-line pt-2 text-[14px] font-semibold text-ink">
              <span>TOTAL</span>
              <span className="tabular-nums font-semibold">
                {(data.total_paise / 100).toFixed(2)}
              </span>
            </div>

            {/* Payment Info */}
            <div className="mt-2 text-center text-[11px] text-muted">
              <p className="font-semibold text-ink">{modalPaymentStatusLabel}</p>
              <p className="text-muted capitalize">
                Method: {(data.payment_method || "Cash").replaceAll("_", " ")}
              </p>
            </div>

            {/* Dynamic QR Code */}
            {qrUrl ? (
              <div className="my-3 flex justify-center">
                <img
                  src={qrUrl}
                  alt={`QR code for ${data.number}`}
                  className="size-28 rounded-md border border-line p-0.5"
                />
              </div>
            ) : null}

            {/* Return Policy */}
            {meta.returnPolicy ? (
              <p className="mb-1.5 text-[9.5px] text-muted">{meta.returnPolicy}</p>
            ) : null}

            {/* Footer */}
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">
              {meta.footerThankYou}
            </p>
          </div>
        ) : null}

        {/* Modal Actions */}
        <div className="flex items-center gap-2 border-t border-line bg-surface p-3.5">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 cursor-pointer rounded-xl border border-line bg-surface py-2.5 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              if (data) {
                printThermalReceipt(data, {
                  paperWidth: effectivePaperWidth,
                  qrDataUrl: qrUrl || undefined,
                });
              } else {
                window.print();
              }
            }}
            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent-btn py-2.5 text-[12.5px] font-semibold text-accent-ink transition hover:opacity-95"
          >
            <Printer size={14} />
            Print Receipt
          </button>
        </div>
      </div>
    </div>
  );
}

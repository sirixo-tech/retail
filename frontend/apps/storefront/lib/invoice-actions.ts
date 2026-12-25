"use client";

import { authHeaders } from "../app/lib/storefront-client";

export interface StorefrontInvoiceUrlOpts {
  token?: string | null;
  phone?: string | null;
}

export interface PrintableStorefrontOrderLine {
  id?: string | null;
  store_item_id?: string | null;
  name: string;
  qty: number;
  unit_price_paise?: number | null;
  line_total_paise?: number | null;
  total_paise?: number | null;
  hsn_code?: string | null;
  gst_rate_pct?: number | null;
  pick_result?: string | null;
  substitution_decision?: string | null;
}

export interface PrintableStorefrontOrder {
  id?: string | null;
  number: string;
  invoice_number?: string | null;
  token_number?: number | string | null;
  token_display?: string | null;
  created_at?: string | null;
  status?: string | null;
  fulfillment?: string | null;
  payment_method?: string | null;
  payment_status?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  customer_gstin?: string | null;
  buyer_gstin?: string | null;
  gstin?: string | null;
  address?: string | null;
  landmark?: string | null;
  pincode?: string | null;
  address_snapshot?:
    | string
    | {
        name?: string | null;
        phone?: string | null;
        email?: string | null;
        gstin?: string | null;
        address?: string | null;
        line1?: string | null;
        line2?: string | null;
        landmark?: string | null;
        city?: string | null;
        state?: string | null;
        pincode?: string | null;
        delivery_slot?: string | null;
        cgst_paise?: number | null;
        sgst_paise?: number | null;
        igst_paise?: number | null;
        cess_paise?: number | null;
        tax_paise?: number | null;
        cgst_pct?: number | null;
        sgst_pct?: number | null;
        igst_pct?: number | null;
        tax_inclusive?: boolean | null;
        is_tax_inclusive?: boolean | null;
      }
    | null;
  subtotal_paise?: number | null;
  delivery_fee_paise?: number | null;
  packaging_fee_paise?: number | null;
  discount_paise?: number | null;
  tip_paise?: number | null;
  tax_paise?: number | null;
  cgst_paise?: number | null;
  sgst_paise?: number | null;
  igst_paise?: number | null;
  cess_paise?: number | null;
  cgst_pct?: number | null;
  sgst_pct?: number | null;
  igst_pct?: number | null;
  tax_inclusive?: boolean | null;
  is_tax_inclusive?: boolean | null;
  total_paise: number;
  coupon_code?: string | null;
  delivery_slot?: string | null;
  lines?: PrintableStorefrontOrderLine[] | null;
}

export interface PrintableStoreInfo {
  name?: string | null;
  legalName?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  isCompositionDealer?: boolean | null;
  currencySymbol?: string | null;
  primaryColor?: string | null;
  footerNote?: string | null;
}

export interface ResolvedOrderTaxBreakdown {
  taxPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  cgstPct: number | null;
  sgstPct: number | null;
  igstPct: number | null;
  taxInclusive: boolean;
  isInterstate: boolean;
}

/**
 * Build the public storefront GST Tax Invoice PDF URL with optional
 * tracking token and/or phone verification query parameters.
 */
export function buildStorefrontInvoicePdfUrl(
  slug: string,
  orderIdOrNumber: string,
  opts?: StorefrontInvoiceUrlOpts,
): string {
  const cleanSlug = String(slug || "").trim();
  const cleanOrder = String(orderIdOrNumber || "").trim();
  const base = `/api/v1/public/stores/${encodeURIComponent(cleanSlug)}/orders/${encodeURIComponent(cleanOrder)}/invoice-pdf`;
  const params = new URLSearchParams();
  const tok = typeof opts?.token === "string" ? opts.token.trim() : "";
  const ph = typeof opts?.phone === "string" ? opts.phone.trim() : "";
  if (tok) params.set("token", tok);
  if (ph) params.set("phone", ph);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Download a storefront GST Tax Invoice PDF cleanly with cookies + customer session headers.
 * Falls back to opening the blob URL in a new tab if programmatic download is blocked.
 */
export async function downloadStorefrontInvoicePdf(
  url: string,
  filename: string,
): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === "undefined") {
    return { ok: false, error: "PDF download is only available in the browser." };
  }
  if (!url || !url.trim()) {
    return { ok: false, error: "Missing store or order details for invoice download." };
  }

  try {
    const res = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: authHeaders({
        Accept: "application/pdf, application/json",
      }),
    });

    if (!res.ok) {
      let serverMsg = "";
      try {
        const ct = res.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          const body = (await res.json()) as {
            error?: { message?: string };
            message?: string;
          };
          serverMsg = String(body?.error?.message || body?.message || "").trim();
        }
      } catch {
        // ignore JSON parse failure on non-JSON error bodies
      }
      if (!serverMsg) {
        if (res.status === 401 || res.status === 403) {
          serverMsg = "Please sign in or open your verified tracking link to download this tax invoice.";
        } else if (res.status === 404) {
          serverMsg = "Tax invoice PDF is not available for this order yet.";
        } else {
          serverMsg = `Could not download tax invoice (HTTP ${res.status}).`;
        }
      }
      return { ok: false, error: serverMsg };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      return {
        ok: false,
        error: body?.error?.message || body?.message || "Server did not return a valid PDF invoice.",
      };
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      return { ok: false, error: "Received an empty tax invoice file. Please try again." };
    }

    const pdfBlob =
      blob.type && blob.type.toLowerCase().includes("pdf")
        ? blob
        : new Blob([blob], { type: "application/pdf" });

    const baseName = (filename || "tax-invoice.pdf")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const safeFilename = baseName.toLowerCase().endsWith(".pdf")
      ? baseName
      : `${baseName || "tax-invoice"}.pdf`;

    const blobUrl = URL.createObjectURL(pdfBlob);
    let downloaded = false;

    try {
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = safeFilename;
      link.rel = "noopener noreferrer";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      downloaded = true;
    } catch {
      downloaded = false;
    }

    if (!downloaded) {
      const opened = window.open(blobUrl, "_blank", "noopener,noreferrer");
      if (!opened) {
        URL.revokeObjectURL(blobUrl);
        return {
          ok: false,
          error: "Browser blocked the invoice download. Please allow downloads or popups and try again.",
        };
      }
    }

    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
    }, 20_000);

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error while downloading tax invoice.",
    };
  }
}

function toSafeInt(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function toOptionalPct(val: unknown): number | null {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/**
 * Normalize GST tax breakdown (CGST/SGST vs IGST & tax_paise) from an order
 * or its embedded address_snapshot payload.
 */
export function resolveOrderTaxBreakdown(
  order?: PrintableStorefrontOrder | null,
): ResolvedOrderTaxBreakdown {
  if (!order) {
    return {
      taxPaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      cessPaise: 0,
      cgstPct: null,
      sgstPct: null,
      igstPct: null,
      taxInclusive: true,
      isInterstate: false,
    };
  }

  const snap =
    order.address_snapshot && typeof order.address_snapshot === "object"
      ? order.address_snapshot
      : null;

  let cgstPaise = toSafeInt(order.cgst_paise ?? snap?.cgst_paise);
  let sgstPaise = toSafeInt(order.sgst_paise ?? snap?.sgst_paise);
  const igstPaise = toSafeInt(order.igst_paise ?? snap?.igst_paise);
  const cessPaise = toSafeInt(order.cess_paise ?? snap?.cess_paise);
  const explicitTax = toSafeInt(order.tax_paise ?? snap?.tax_paise);

  let taxPaise = explicitTax;
  if (igstPaise > 0) {
    taxPaise = Math.max(taxPaise, igstPaise + cessPaise);
  } else if (cgstPaise > 0 || sgstPaise > 0) {
    taxPaise = Math.max(taxPaise, cgstPaise + sgstPaise + cessPaise);
  } else if (taxPaise > cessPaise) {
    const gstOnly = taxPaise - cessPaise;
    cgstPaise = Math.floor(gstOnly / 2);
    sgstPaise = gstOnly - cgstPaise;
  } else if (cessPaise > 0) {
    taxPaise = Math.max(taxPaise, cessPaise);
  }

  const cgstPct = toOptionalPct(order.cgst_pct ?? snap?.cgst_pct);
  const sgstPct = toOptionalPct(order.sgst_pct ?? snap?.sgst_pct);
  const igstPct = toOptionalPct(order.igst_pct ?? snap?.igst_pct);

  const explicitInclusive =
    order.is_tax_inclusive ??
    order.tax_inclusive ??
    snap?.is_tax_inclusive ??
    snap?.tax_inclusive;
  let taxInclusive = true;
  if (typeof explicitInclusive === "boolean") {
    taxInclusive = explicitInclusive;
  } else if (taxPaise > 0 && typeof order.subtotal_paise === "number") {
    const baseWithoutTax =
      (order.subtotal_paise || 0) +
      (order.delivery_fee_paise || 0) +
      (order.packaging_fee_paise || 0) +
      (order.tip_paise || 0) -
      (order.discount_paise || 0);
    if (Math.abs(baseWithoutTax + taxPaise - (order.total_paise || 0)) <= 2) {
      taxInclusive = false;
    }
  }

  return {
    taxPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    cessPaise,
    cgstPct,
    sgstPct,
    igstPct,
    taxInclusive,
    isInterstate: igstPaise > 0,
  };
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMoney(paise: number, currencySymbol = "₹"): string {
  const safePaise = Number.isFinite(paise) ? paise : 0;
  const amount = safePaise / 100;
  return `${currencySymbol}${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatOrderDate(raw?: string | null): string {
  if (!raw) {
    return new Date().toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function resolveAddressText(order: PrintableStorefrontOrder): string {
  if (typeof order.address === "string" && order.address.trim()) {
    return [order.address.trim(), order.landmark?.trim(), order.pincode?.trim()]
      .filter(Boolean)
      .join(", ");
  }
  if (typeof order.address_snapshot === "string" && order.address_snapshot.trim()) {
    return order.address_snapshot.trim();
  }
  if (order.address_snapshot && typeof order.address_snapshot === "object") {
    const s = order.address_snapshot;
    return [s.address, s.line1, s.line2, s.landmark, s.city, s.state, s.pincode]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .join(", ");
  }
  return "";
}

/**
 * Opens a clean, theme-styled, self-contained HTML GST Tax Invoice / Order Receipt
 * popup window and triggers browser printing (`window.print()`).
 */
export function printStorefrontOrderReceipt(
  order: PrintableStorefrontOrder,
  storeInfo?: PrintableStoreInfo,
): { ok: boolean; error?: string } {
  if (typeof window === "undefined") {
    return { ok: false, error: "Printing is only available in the browser." };
  }

  const win = window.open("", "_blank", "width=860,height=960");
  if (!win) {
    return {
      ok: false,
      error: "Please allow popups for this site to open the printable receipt.",
    };
  }
  try {
    win.opener = null;
  } catch {
    // Ignore cross-origin opener restrictions
  }

  const currency = storeInfo?.currencySymbol?.trim() || "₹";
  const accent =
    storeInfo?.primaryColor && /^#[0-9a-f]{3,8}$/i.test(storeInfo.primaryColor.trim())
      ? storeInfo.primaryColor.trim()
      : "#15803d";

  const snap =
    order.address_snapshot && typeof order.address_snapshot === "object"
      ? order.address_snapshot
      : null;

  const storeName = storeInfo?.name?.trim() || "Retail Store";
  const storeLegalName =
    storeInfo?.legalName?.trim() &&
    storeInfo.legalName.trim().toLowerCase() !== storeName.toLowerCase()
      ? storeInfo.legalName.trim()
      : "";
  const storeAddressParts = [
    storeInfo?.address?.trim(),
    storeInfo?.city?.trim(),
    storeInfo?.pincode?.trim(),
  ].filter(Boolean);
  // Deduplicate if city/pincode is already included in address
  const storeAddress = storeAddressParts.reduce<string[]>((acc, part) => {
    if (!part) return acc;
    if (acc.some((existing) => existing.toLowerCase().includes(part.toLowerCase()))) {
      return acc;
    }
    acc.push(part);
    return acc;
  }, []).join(", ");
  const storeGstin = storeInfo?.gstin?.trim().toUpperCase() || "";
  const storePhone = storeInfo?.phone?.trim() || "";
  const storeEmail = storeInfo?.email?.trim() || "";

  const orderNumber = String(order.number || order.id || "ORDER").trim();
  const invoiceNumber = String(order.invoice_number || "").trim();
  const tokenDisplay =
    order.token_display?.trim() ||
    (order.token_number !== null && order.token_number !== undefined && String(order.token_number).trim() !== ""
      ? `#${String(order.token_number).trim()}`
      : "");
  const dateDisplay = formatOrderDate(order.created_at);

  const customerName = (order.customer_name || snap?.name || "Customer").trim();
  const customerPhone = (order.customer_phone || snap?.phone || "").trim();
  const customerEmail = (order.customer_email || snap?.email || "").trim();
  const buyerGstin = String(
    order.buyer_gstin || order.customer_gstin || order.gstin || snap?.gstin || "",
  )
    .trim()
    .toUpperCase();
  const deliveryAddress = resolveAddressText(order);
  const deliverySlot = (order.delivery_slot || snap?.delivery_slot || "").trim();

  const paymentMethod = String(order.payment_method || "cod")
    .replace(/_/g, " ")
    .toUpperCase();
  const paymentStatus = String(order.payment_status || (paymentMethod === "COD" ? "PAY ON DELIVERY" : "PAID"))
    .replace(/_/g, " ")
    .toUpperCase();
  const fulfillmentLabel =
    String(order.fulfillment || "delivery").toLowerCase() === "pickup"
      ? "Store Counter Pickup"
      : "Doorstep Delivery";
  const statusLabel = order.status
    ? String(order.status).replace(/_/g, " ").toUpperCase()
    : "CONFIRMED";

  const tax = resolveOrderTaxBreakdown(order);
  const isComposition = Boolean(storeInfo?.isCompositionDealer);
  const isTaxInvoice = !isComposition && Boolean(storeGstin || buyerGstin || tax.taxPaise > 0 || invoiceNumber);
  const docTitle = isComposition ? "BILL OF SUPPLY" : isTaxInvoice ? "TAX INVOICE" : "ORDER RECEIPT";

  const rawLines = Array.isArray(order.lines) ? order.lines : [];
  const computedLinesSubtotal = rawLines.reduce((sum, ln) => {
    const removed =
      ln.pick_result === "unavailable" ||
      ln.pick_result === "damaged" ||
      ln.substitution_decision === "removed";
    if (removed) return sum;
    const lt =
      typeof ln.line_total_paise === "number"
        ? ln.line_total_paise
        : typeof ln.total_paise === "number"
          ? ln.total_paise
          : Math.round((ln.qty || 1) * (ln.unit_price_paise || 0));
    return sum + lt;
  }, 0);

  const subtotalPaise =
    typeof order.subtotal_paise === "number" && order.subtotal_paise > 0
      ? order.subtotal_paise
      : computedLinesSubtotal > 0
        ? computedLinesSubtotal
        : Math.max(0, (order.total_paise || 0) - (order.delivery_fee_paise || 0) + (order.discount_paise || 0));
  const deliveryFeePaise = Math.max(0, Number(order.delivery_fee_paise ?? 0));
  const packagingFeePaise = Math.max(0, Number(order.packaging_fee_paise ?? 0));
  const discountPaise = Math.max(0, Number(order.discount_paise ?? 0));
  const tipPaise = Math.max(0, Number(order.tip_paise ?? 0));
  // HIGH-09: `PlaceOrder.php` already includes `tip_paise` inside `order.total_paise`; never add it a second time!
  const grandTotalPaise = Math.max(0, Number(order.total_paise ?? 0));

  const linesHtml =
    rawLines.length > 0
      ? rawLines
          .map((ln, index) => {
            const qty = Number(ln.qty || 1);
            const removed =
              ln.pick_result === "unavailable" ||
              ln.pick_result === "damaged" ||
              ln.substitution_decision === "removed";
            const lineTotal = removed
              ? 0
              : typeof ln.line_total_paise === "number"
                ? ln.line_total_paise
                : typeof ln.total_paise === "number"
                  ? ln.total_paise
                  : Math.round(qty * Number(ln.unit_price_paise || 0));
            const unitPrice =
              typeof ln.unit_price_paise === "number" && ln.unit_price_paise > 0
                ? ln.unit_price_paise
                : qty > 0
                  ? Math.round(lineTotal / qty)
                  : lineTotal;
            const metaTags = [
              ln.hsn_code ? `HSN: ${escapeHtml(ln.hsn_code)}` : "",
              typeof ln.gst_rate_pct === "number" && ln.gst_rate_pct > 0
                ? `GST ${escapeHtml(ln.gst_rate_pct)}%`
                : "",
              removed ? "Removed / Unavailable" : "",
            ]
              .filter(Boolean)
              .join(" · ");

            return `
              <tr class="${removed ? "row-muted" : ""}">
                <td class="col-idx">${index + 1}</td>
                <td class="col-item">
                  <div class="item-name">${escapeHtml(ln.name || "Item")}</div>
                  ${metaTags ? `<div class="item-meta">${metaTags}</div>` : ""}
                </td>
                <td class="col-num">${escapeHtml(Number.isInteger(qty) ? qty : qty.toFixed(2))}</td>
                <td class="col-num">${escapeHtml(formatMoney(unitPrice, currency))}</td>
                <td class="col-num col-strong">${escapeHtml(formatMoney(lineTotal, currency))}</td>
              </tr>
            `;
          })
          .join("")
      : `
          <tr>
            <td class="col-idx">1</td>
            <td class="col-item">
              <div class="item-name">Order #${escapeHtml(orderNumber)}</div>
              <div class="item-meta">Consolidated order total</div>
            </td>
            <td class="col-num">1</td>
            <td class="col-num">${escapeHtml(formatMoney(subtotalPaise, currency))}</td>
            <td class="col-num col-strong">${escapeHtml(formatMoney(subtotalPaise, currency))}</td>
          </tr>
        `;

  const taxRowsHtml = (() => {
    if (tax.taxPaise <= 0) return "";
    const parts: string[] = [];
    if (tax.isInterstate && tax.igstPaise > 0) {
      const pct = tax.igstPct ? ` (${tax.igstPct}%)` : "";
      parts.push(`
        <tr class="tax-row">
          <td>IGST${escapeHtml(pct)}${tax.taxInclusive ? " (incl.)" : ""}</td>
          <td class="col-num">${escapeHtml(formatMoney(tax.igstPaise, currency))}</td>
        </tr>
      `);
    } else {
      if (tax.cgstPaise > 0) {
        const pct = tax.cgstPct ? ` (${tax.cgstPct}%)` : "";
        parts.push(`
          <tr class="tax-row">
            <td>CGST${escapeHtml(pct)}${tax.taxInclusive ? " (incl.)" : ""}</td>
            <td class="col-num">${escapeHtml(formatMoney(tax.cgstPaise, currency))}</td>
          </tr>
        `);
      }
      if (tax.sgstPaise > 0) {
        const pct = tax.sgstPct ? ` (${tax.sgstPct}%)` : "";
        parts.push(`
          <tr class="tax-row">
            <td>SGST${escapeHtml(pct)}${tax.taxInclusive ? " (incl.)" : ""}</td>
            <td class="col-num">${escapeHtml(formatMoney(tax.sgstPaise, currency))}</td>
          </tr>
        `);
      }
    }
    if (tax.cessPaise > 0) {
      parts.push(`
        <tr class="tax-row">
          <td>GST Cess${tax.taxInclusive ? " (incl.)" : ""}</td>
          <td class="col-num">${escapeHtml(formatMoney(tax.cessPaise, currency))}</td>
        </tr>
      `);
    }
    parts.push(`
      <tr class="tax-total-row">
        <td>Total GST${tax.taxInclusive ? " (Included in prices)" : ""}</td>
        <td class="col-num">${escapeHtml(formatMoney(tax.taxPaise, currency))}</td>
      </tr>
    `);
    return parts.join("");
  })();

  const footerNote =
    storeInfo?.footerNote?.trim() ||
    "Thank you for shopping with us! This is a computer-generated invoice and does not require a physical signature.";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(docTitle)} — ${escapeHtml(invoiceNumber || orderNumber)}</title>
  <style>
    :root {
      --accent: ${accent};
      --ink: #0f172a;
      --muted: #475569;
      --line: #e2e8f0;
      --soft: #f8fafc;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #f1f5f9;
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      max-width: 780px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .btn {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: var(--ink);
      border-radius: 10px;
      padding: 8px 14px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary {
      border-color: var(--accent);
      background: var(--accent);
      color: #ffffff;
    }
    .sheet {
      max-width: 780px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 16px;
      border: 1px solid var(--line);
      overflow: hidden;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    }
    .accent-bar {
      height: 6px;
      background: var(--accent);
    }
    .body {
      padding: 28px 30px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      padding-bottom: 20px;
      border-bottom: 1.5px solid var(--line);
    }
    .doc-badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--accent) 12%, white);
      color: var(--accent);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      margin-bottom: 8px;
    }
    .store-name {
      margin: 0;
      font-size: 21px;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: var(--ink);
    }
    .store-sub {
      margin: 2px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .gstin-pill {
      display: inline-block;
      margin-top: 6px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--soft);
      border: 1px solid var(--line);
      font-size: 11.5px;
      font-weight: 700;
      color: var(--ink);
    }
    .meta-box {
      text-align: right;
      min-width: 220px;
    }
    .meta-row {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 3px;
    }
    .meta-row strong {
      color: var(--ink);
      font-weight: 700;
    }
    .cards {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 16px;
      margin: 18px 0 22px;
    }
    .card {
      background: var(--soft);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 13px 15px;
    }
    .card-title {
      font-size: 10.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .card-name {
      font-size: 14px;
      font-weight: 700;
      color: var(--ink);
    }
    .card-line {
      font-size: 12px;
      color: var(--muted);
      margin-top: 2px;
    }
    .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      background: #e2e8f0;
      color: #1e293b;
    }
    .pill-accent {
      background: color-mix(in srgb, var(--accent) 14%, white);
      color: var(--accent);
    }
    table.items {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18px;
    }
    table.items th {
      text-align: left;
      padding: 10px 10px;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      background: var(--soft);
      border-top: 1px solid var(--line);
      border-bottom: 1.5px solid var(--line);
    }
    table.items th.col-num,
    table.items td.col-num {
      text-align: right;
      white-space: nowrap;
    }
    table.items td {
      padding: 10px 10px;
      border-bottom: 1px solid var(--line);
      vertical-align: top;
      font-size: 12.5px;
    }
    table.items td.col-idx {
      width: 34px;
      color: var(--muted);
      font-weight: 600;
    }
    .item-name {
      font-weight: 600;
      color: var(--ink);
    }
    .item-meta {
      font-size: 11px;
      color: var(--muted);
      margin-top: 2px;
    }
    .col-strong {
      font-weight: 700;
      color: var(--ink);
    }
    .row-muted td {
      opacity: 0.55;
      text-decoration: line-through;
    }
    .summary-wrap {
      display: flex;
      justify-content: flex-end;
    }
    table.summary {
      width: 320px;
      max-width: 100%;
      border-collapse: collapse;
    }
    table.summary td {
      padding: 5px 4px;
      font-size: 12.5px;
      color: var(--muted);
    }
    table.summary td.col-num {
      text-align: right;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
    }
    table.summary tr.discount-row td {
      color: #15803d;
    }
    table.summary tr.tax-row td {
      font-size: 12px;
      color: var(--muted);
    }
    table.summary tr.tax-total-row td {
      font-size: 12px;
      font-weight: 700;
      color: var(--ink);
      border-top: 1px dashed var(--line);
      padding-top: 6px;
    }
    table.summary tr.grand-total td {
      padding-top: 10px;
      margin-top: 6px;
      border-top: 2px solid var(--ink);
      font-size: 15.5px;
      font-weight: 900;
      color: var(--ink);
    }
    table.summary tr.grand-total td.col-num {
      color: var(--accent);
    }
    .footer {
      margin-top: 26px;
      padding-top: 16px;
      border-top: 1px solid var(--line);
      text-align: center;
      font-size: 11.5px;
      color: var(--muted);
    }
    .footer strong {
      color: var(--ink);
    }
    @media (max-width: 600px) {
      body { padding: 10px; }
      .body { padding: 18px; }
      .header { flex-direction: column; }
      .meta-box { text-align: left; }
      .cards { grid-template-columns: 1fr; }
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .toolbar { display: none !important; }
      .sheet { border: none; box-shadow: none; border-radius: 0; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" class="btn btn-primary" onclick="window.print()">Print / Save as PDF</button>
    <button type="button" class="btn" onclick="window.close()">Close</button>
  </div>
  <div class="sheet">
    <div class="accent-bar"></div>
    <div class="body">
      <div class="header">
        <div>
          <span class="doc-badge">${escapeHtml(docTitle)}</span>
          <h1 class="store-name">${escapeHtml(storeName)}</h1>
          ${storeLegalName ? `<p class="store-sub">${escapeHtml(storeLegalName)}</p>` : ""}
          ${storeAddress ? `<p class="store-sub">${escapeHtml(storeAddress)}</p>` : ""}
          ${
            storePhone || storeEmail
              ? `<p class="store-sub">${[
                  storePhone ? `Ph: ${escapeHtml(storePhone)}` : "",
                  storeEmail ? escapeHtml(storeEmail) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}</p>`
              : ""
          }
          ${storeGstin ? `<div class="gstin-pill mono">GSTIN: ${escapeHtml(storeGstin)}</div>` : ""}
        </div>
        <div class="meta-box">
          ${
            invoiceNumber
              ? `<div class="meta-row">Invoice #: <strong class="mono">${escapeHtml(invoiceNumber)}</strong></div>`
              : ""
          }
          <div class="meta-row">Order #: <strong class="mono">${escapeHtml(orderNumber)}</strong></div>
          ${tokenDisplay ? `<div class="meta-row">Token #: <strong class="mono">${escapeHtml(tokenDisplay)}</strong></div>` : ""}
          <div class="meta-row">Date: <strong>${escapeHtml(dateDisplay)}</strong></div>
          <div class="meta-row">Order Status: <span class="pill pill-accent">${escapeHtml(statusLabel)}</span></div>
        </div>
      </div>

      <div class="cards">
        <div class="card">
          <div class="card-title">Billed &amp; Delivered To</div>
          <div class="card-name">${escapeHtml(customerName)}</div>
          ${customerPhone ? `<div class="card-line mono">${escapeHtml(customerPhone)}</div>` : ""}
          ${customerEmail ? `<div class="card-line">${escapeHtml(customerEmail)}</div>` : ""}
          ${deliveryAddress ? `<div class="card-line">${escapeHtml(deliveryAddress)}</div>` : ""}
          ${buyerGstin ? `<div class="gstin-pill mono">Buyer GSTIN: ${escapeHtml(buyerGstin)}</div>` : ""}
        </div>
        <div class="card">
          <div class="card-title">Payment &amp; Fulfillment</div>
          <div class="card-line">Mode: <strong>${escapeHtml(paymentMethod)}</strong></div>
          <div class="card-line">Status: <span class="pill">${escapeHtml(paymentStatus)}</span></div>
          <div class="card-line">Fulfillment: <strong>${escapeHtml(fulfillmentLabel)}</strong></div>
          ${deliverySlot ? `<div class="card-line">Slot: <strong>${escapeHtml(deliverySlot)}</strong></div>` : ""}
          ${order.coupon_code ? `<div class="card-line">Coupon: <strong class="mono">${escapeHtml(order.coupon_code)}</strong></div>` : ""}
        </div>
      </div>

      <table class="items">
        <thead>
          <tr>
            <th>#</th>
            <th>Item</th>
            <th class="col-num">Qty</th>
            <th class="col-num">Price</th>
            <th class="col-num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${linesHtml}
        </tbody>
      </table>

      <div class="summary-wrap">
        <table class="summary">
          <tbody>
            <tr>
              <td>Items Subtotal</td>
              <td class="col-num">${escapeHtml(formatMoney(subtotalPaise, currency))}</td>
            </tr>
            ${
              packagingFeePaise > 0
                ? `<tr>
                    <td>Packaging Charges</td>
                    <td class="col-num">${escapeHtml(formatMoney(packagingFeePaise, currency))}</td>
                  </tr>`
                : ""
            }
            <tr>
              <td>Delivery Fee</td>
              <td class="col-num">${
                deliveryFeePaise === 0 ? "FREE" : escapeHtml(formatMoney(deliveryFeePaise, currency))
              }</td>
            </tr>
            ${
              discountPaise > 0
                ? `<tr class="discount-row">
                    <td>Discount${order.coupon_code ? ` (${escapeHtml(order.coupon_code)})` : ""}</td>
                    <td class="col-num">-${escapeHtml(formatMoney(discountPaise, currency))}</td>
                  </tr>`
                : ""
            }
            ${
              tipPaise > 0
                ? `<tr>
                    <td>Delivery Partner Tip</td>
                    <td class="col-num">${escapeHtml(formatMoney(tipPaise, currency))}</td>
                  </tr>`
                : ""
            }
            ${taxRowsHtml}
            <tr class="grand-total">
              <td>Grand Total</td>
              <td class="col-num">${escapeHtml(formatMoney(grandTotalPaise, currency))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="footer">
        <div><strong>${escapeHtml(storeName)}</strong>${storePhone ? ` · Support: ${escapeHtml(storePhone)}` : ""}</div>
        <div style="margin-top:4px;">${escapeHtml(footerNote)}</div>
      </div>
    </div>
  </div>
  <script>
    window.addEventListener("load", function () {
      setTimeout(function () {
        try { window.print(); } catch (e) {}
      }, 220);
    });
  </script>
</body>
</html>`;

  try {
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.opener = null;
    win.focus();
    return { ok: true };
  } catch (err) {
    try {
      win.close();
    } catch {
      // ignore
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to render printable receipt.",
    };
  }
}

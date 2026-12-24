import { formatInr } from "@selfx/types";
import { DEFAULT_BRAND_CONFIG } from "@selfx/ui";
import { escHtml, printThermalReceipt, type ReceiptData } from "../../components/receipt-modal";
import { paperWidthToPrintCss } from "../lib/shared-receipt-renderer";
import {
  buildScaleBarcodeValue,
  renderBarcodeSvgString,
  type WeighingScaleConfig,
} from "../lib/weighing-scale";
import {
  defaultPosSettings,
  POS_SETTINGS_KEY,
  type HeldDraft,
  type Item,
  type KioskQrReceipt,
  type LastCreditNote,
  type LastVoidSlip,
  type ParkedSale,
  type PosSettings,
  type PrinterLifecycleState,
  type ShiftSummary,
  type SoundTone,
} from "./pos-types";

export function getEffectiveAvailable(item: {
  available?: number | null;
  onHand?: number | null;
  reserved?: number | null;
}): number {
  if (item.available != null && Number.isFinite(Number(item.available))) {
    return Number(item.available);
  }
  return Math.max(0, Number(item.onHand ?? 0) - Number(item.reserved ?? 0));
}

export function isItemOutOfStock(item: {
  isAvailable?: boolean;
  trackStock?: boolean;
  available?: number | null;
  onHand?: number | null;
  reserved?: number | null;
}): boolean {
  return (
    item.isAvailable === false ||
    (item.trackStock !== false && getEffectiveAvailable(item) <= 0.0001)
  );
}

export function loadPosSettings(): PosSettings {
  if (typeof window === "undefined") return defaultPosSettings;
  try {
    const raw = localStorage.getItem(POS_SETTINGS_KEY);
    if (!raw) return defaultPosSettings;
    const parsed = JSON.parse(raw) as Partial<PosSettings> & { defaultPayMethod?: string };
    const rawPayMethod = parsed.defaultPayMethod;
    const safePayMethod: PosSettings["defaultPayMethod"] =
      rawPayMethod === "upi" || rawPayMethod === "card" || rawPayMethod === "cash"
        ? rawPayMethod
        : "cash";
    return {
      ...defaultPosSettings,
      ...parsed,
      defaultPayMethod: safePayMethod,
      allowOversell: false,
      tapSound: parsed.tapSound ?? true,
      cartPosition: parsed.cartPosition ?? "right",
      themeMode: parsed.themeMode === "dark" ? "dark" : "light",
    };
  } catch {
    return defaultPosSettings;
  }
}

let sharedAudioCtx: AudioContext | null = null;

export function playPosSound(toneType: SoundTone = "beep", volume = 0.7) {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume();
    }
    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const peakGain = Math.max(0.01, Math.min(0.25, volume * 0.14));

    if (toneType === "click") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1200, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.035);
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } else if (toneType === "chime") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(784, now);
      osc.frequency.setValueAtTime(1046.5, now + 0.055);
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } else if (toneType === "pop") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.05);
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, now);
      gain.gain.setValueAtTime(peakGain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
    }
  } catch {
    // Ignore audio context restrictions if not yet interacted
  }
}

export function printPackingSlipWindow(
  order: any,
  printerLifecycle: PrinterLifecycleState,
) {
  const popup = window.open("", "_blank", "width=460,height=650");
  if (!popup) return;
  const { pageSize, contentWidth } = paperWidthToPrintCss(printerLifecycle.packingSlipPaperMm);
  const rows = (order.lines || [])
    .map(
      (l: any) =>
        `<tr><td style="font-size:13px;font-weight:600;padding:6px 0;border-bottom:1px dashed #ccc">${escHtml(l.qty)}x ${escHtml(l.name)}</td><td style="text-align:right;padding:6px 0;border-bottom:1px dashed #ccc;font-family:monospace">₹${escHtml((((l.total_paise || l.qty * (l.unit_price_paise || 0)) || 0) / 100).toFixed(2))}</td></tr>`,
    )
    .join("");
  const customerInfo = order.customer_name
    ? `<p style="margin:4px 0"><strong>Customer:</strong> ${escHtml(order.customer_name)} ${order.customer_phone ? `(${escHtml(order.customer_phone)})` : ""}</p>`
    : "";
  const addressInfo = order.address
    ? `<p style="margin:4px 0;font-size:11px;color:#555"><strong>Delivery Address:</strong> ${escHtml(order.address)}${order.city ? `, ${escHtml(order.city)}` : ""}${order.pincode ? ` - ${escHtml(order.pincode)}` : ""}</p>`
    : "";
  const notesInfo = order.order_notes
    ? `<p style="margin:4px 0;font-size:11px;background:#f5f5f5;padding:4px"><strong>Notes:</strong> ${escHtml(order.order_notes)}</p>`
    : "";

  const tokenStr = order.token_number
    ? String(Number(order.token_number))
    : String(order.display_token || "").replace(/^K-/i, "").replace(/^0+(?=\d)/, "");
  const tokenBanner = tokenStr
    ? `<div style="text-align:center;margin:6px 0;padding:4px 8px;border:1.5px solid #000;font-size:15px;font-weight:800;letter-spacing:1px">TOKEN #${escHtml(tokenStr)}</div>`
    : "";
  const channelLabel = order.channel === "online" ? "Online Storefront" : "POS Counter";
  const fulfillmentLabel = escHtml(String(order.fulfillment || "Store Pickup").toUpperCase());
  const dateStr = escHtml(new Date(order.created_at).toLocaleString());
  const totalStr = escHtml(((order.total_paise || 0) / 100).toFixed(2));

  popup.document.write(
    `<!doctype html><html><head><title>Packing Slip - ${escHtml(order.number)}</title><style>@page{size:${pageSize};margin:3mm}body{font-family:Inter,sans-serif;width:${contentWidth};margin:12px auto;color:#1a1d23}h2{text-align:center;margin:4px 0;font-size:15px;text-transform:uppercase}p{margin:3px 0;font-size:12px}table{width:100%;margin:10px 0;border-collapse:collapse}</style></head><body><h2>*** PACKING SLIP ***</h2>${tokenBanner}<p><strong>Order:</strong> ${escHtml(order.number)}</p><p><strong>Channel:</strong> ${channelLabel} · ${fulfillmentLabel}</p><p><strong>Date:</strong> ${dateStr}</p>${customerInfo}${addressInfo}${notesInfo}<table style="margin-top:8px">${rows}</table><div style="border-top:1px solid #000;margin-top:8px;padding-top:4px;display:flex;justify-content:space-between;font-size:13px"><strong>Total Amount:</strong><strong style="font-family:monospace">₹${totalStr}</strong></div><p style="text-align:center;margin-top:16px;font-size:10px;color:#888">Verified & Packed by Retail Staff</p></body></html>`,
  );
  popup.document.close();
  popup.focus();
  popup.print();
}

export function printOrderReceiptWindow(
  order: any,
  opts: {
    printerLifecycle: PrinterLifecycleState;
    receiptFooter: string;
    brandAppName?: string;
  },
) {
  const popup = window.open("", "_blank", "width=460,height=720");
  if (!popup) return;
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const channelMm =
    order.channel === "online"
      ? opts.printerLifecycle.onlinePaperMm
      : opts.printerLifecycle.posPaperMm;
  const { pageSize, contentWidth } = paperWidthToPrintCss(channelMm);
  const tokenStr = order.token_number
    ? String(Number(order.token_number))
    : String(order.display_token || "").replace(/^K-/i, "").replace(/^0+(?=\d)/, "");
  const tokenBanner = tokenStr
    ? `<p style="text-align:center;font-size:15px;font-weight:800;margin:4px 0">TOKEN #${escHtml(tokenStr)}</p>`
    : "";
  const rows = (order.lines || [])
    .map(
      (l: any) =>
        `<tr><td style="padding:6px 0;border-bottom:1px dashed #ccc">${escHtml(l.name)}<br><span style="font-size:11px;color:#666">${escHtml(l.qty)} × ₹${escHtml(((l.unit_price_paise || 0) / 100).toFixed(2))}</span></td><td style="text-align:right;padding:6px 0;border-bottom:1px dashed #ccc">₹${escHtml((((l.total_paise || l.qty * (l.unit_price_paise || 0)) || 0) / 100).toFixed(2))}</td></tr>`,
    )
    .join("");
  const dateStr = escHtml(new Date(order.created_at).toLocaleString());
  const totalStr = escHtml(((order.total_paise || 0) / 100).toFixed(2));
  popup.document.write(
    `<!doctype html><html><head><title>${escHtml(order.number)}</title><style>@page{size:${pageSize};margin:3mm}body{font-family:Inter,sans-serif;width:${contentWidth};margin:16px auto;color:#1a1d23}h1{font-size:16px;text-align:center;margin-bottom:4px}table{width:100%;border-collapse:collapse;font-size:13px;margin:10px 0}.muted{color:#5c6570;font-size:12px;text-align:center;margin:2px 0}</style></head><body><h1>${escHtml(order.store_name || fallbackStore)}</h1>${tokenBanner}<p class="muted">${escHtml(order.number)}<br>${dateStr}</p>${order.customer_name ? `<p class="muted">Customer: ${escHtml(order.customer_name)}</p>` : ""}<table>${rows}</table><p style="display:flex;justify-content:space-between;font-size:15px;margin-top:8px"><strong>Total</strong> <strong>₹${totalStr}</strong></p><p class="muted">${escHtml(opts.receiptFooter || "Thank you for shopping with us!")}</p></body></html>`,
  );
  popup.document.close();
  popup.focus();
  popup.print();
}

export function printKioskHandoverReceiptWindow(
  rec: KioskQrReceipt,
  opts: {
    storeName: string;
    receiptFooter: string;
    paperWidth: "80mm" | "58mm";
    brandAppName?: string;
  },
) {
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const handoverData: ReceiptData = {
    number: rec.order_number,
    token_number: rec.token_number ?? null,
    display_token: rec.display_token ?? null,
    store: rec.store_name || opts.storeName || fallbackStore,
    address: rec.store_address || "",
    support_phone: rec.store_phone || "",
    created_at: rec.validated_at || new Date().toISOString(),
    subtotal_paise: rec.subtotal_paise,
    discount_paise: rec.discount_paise ?? 0,
    total_paise: rec.total_paise,
    payment_method: rec.payment_method || "PREPAID",
    order_type: "Kiosk Counter Handover",
    customer_name: rec.customer_name || undefined,
    customer_phone: rec.customer_phone || undefined,
    qr_code: rec.qr_code || rec.order_number,
    stamp_text: rec.stamp_text || "QR VERIFIED AT COUNTER — READY TO SERVE",
    lines: (rec.lines || []).map((l) => ({
      name: `${rec.print_serving_checklist !== false ? "[✓] " : ""}${l.name}`,
      qty: l.qty,
      unit_price_paise: l.price,
      total_paise: l.total,
    })),
    footer: opts.receiptFooter || "HANDOVER VERIFIED AT COUNTER",
  };
  printThermalReceipt(handoverData, opts.paperWidth);
}

export function printHeldEstimateWindow(
  hold: HeldDraft,
  opts: {
    catalog: Item[];
    storeName: string;
    printerLifecycle: PrinterLifecycleState;
    brandAppName?: string;
    onPopupBlocked?: () => void;
  },
) {
  const popup = window.open("", "_blank", "width=380,height=640");
  if (!popup) {
    opts.onPopupBlocked?.();
    return;
  }
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const { pageSize, contentWidth } = paperWidthToPrintCss(opts.printerLifecycle.posPaperMm);
  let estimateTotal = 0;
  const rowsHtml = hold.lines
    .map((l) => {
      const item = opts.catalog.find((c) => c.id === l.store_item_id);
      const name = item?.name || `Item ${l.store_item_id.slice(0, 6)}`;
      const unitPaise = item?.paise ?? 0;
      const linePaise = Math.round(unitPaise * l.qty);
      estimateTotal += linePaise;
      return `<tr><td style="padding:4px 0;"><strong>${escHtml(l.qty)}× ${escHtml(name)}</strong><div style="font-size:10px;color:#64748b;">@ ${(unitPaise / 100).toFixed(2)}</div></td><td style="text-align:right;padding:4px 0;font-variant-numeric:tabular-nums;">${(linePaise / 100).toFixed(2)}</td></tr>`;
    })
    .join("");
  popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Estimate - ${escHtml(hold.label || hold.id.slice(0, 8))}</title>
  <style>
    @page { size: ${pageSize}; margin: 3mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: ${contentWidth}; margin: 0 auto; color: #0f172a; font-size: 11.5px; line-height: 1.35; }
    .center { text-align: center; }
    .dashed { border-top: 1px dashed #64748b; margin: 7px 0; }
    table { width: 100%; border-collapse: collapse; }
  </style>
</head>
<body>
  <div class="center" style="border:1.5px dashed #0f172a;padding:4px;font-weight:700;font-size:11px;margin-bottom:6px;">
    *** ESTIMATE / NOT A TAX INVOICE ***
  </div>
  <div class="center">
    <div style="font-size:14px;font-weight:700;">${escHtml(opts.storeName || fallbackStore)}</div>
    <div style="font-size:10.5px;color:#475569;">Held Draft: ${escHtml(hold.label || hold.id.slice(0, 8))}</div>
    <div style="font-size:10.5px;color:#475569;">${escHtml(new Date().toLocaleString("en-IN"))}</div>
  </div>
  <div class="dashed"></div>
  <table>${rowsHtml}</table>
  <div class="dashed"></div>
  <div style="display:flex;justify-content:space-between;font-size:13.5px;font-weight:700;">
    <span>ESTIMATED TOTAL</span>
    <span>${escHtml(formatInr(estimateTotal))}</span>
  </div>
  <div class="dashed"></div>
  <div class="center" style="font-size:10px;color:#475569;">
    Prices valid at time of estimate. Present this slip at the POS counter to complete billing.
  </div>
  <script>window.onload=function(){window.focus();window.print();};</script>
</body>
</html>`);
  popup.document.close();
}

export function printCreditNoteSlipWindow(
  cn: LastCreditNote,
  opts: {
    storeName: string;
    printerLifecycle: PrinterLifecycleState;
    brandAppName?: string;
  },
) {
  const popup = window.open("", "_blank", "width=380,height=600");
  if (!popup) return;
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const { pageSize, contentWidth } = paperWidthToPrintCss(opts.printerLifecycle.posPaperMm);
  popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Credit Note - ${escHtml(cn.creditNoteNumber)}</title>
  <style>
    @page { size: ${pageSize}; margin: 3mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: ${contentWidth}; margin: 0 auto; color: #0f172a; font-size: 11.5px; line-height: 1.4; }
    .center { text-align: center; }
    .dashed { border-top: 1px dashed #64748b; margin: 7px 0; }
    .row { display: flex; justify-content: space-between; margin: 3px 0; }
  </style>
</head>
<body>
  <div class="center" style="border:1.5px solid #0f172a;padding:4px;font-weight:700;font-size:12px;margin-bottom:6px;">
    RETURN / CREDIT NOTE
  </div>
  <div class="center">
    <div style="font-size:14px;font-weight:700;">${escHtml(opts.storeName || fallbackStore)}</div>
    <div style="font-size:10.5px;color:#475569;">Credit Note #: <strong>${escHtml(cn.creditNoteNumber)}</strong></div>
    <div style="font-size:10.5px;color:#475569;">Original Bill: ${escHtml(cn.originalInvoice)}</div>
    <div style="font-size:10.5px;color:#475569;">${escHtml(new Date(cn.createdAt).toLocaleString("en-IN"))}</div>
  </div>
  <div class="dashed"></div>
  <div class="row"><span><strong>${escHtml(cn.qty)}× ${escHtml(cn.itemName)}</strong></span><span>${cn.amountPaise > 0 ? escHtml(formatInr(cn.amountPaise)) : "Returned"}</span></div>
  <div style="font-size:10.5px;color:#475569;margin-top:4px;">Reason: ${escHtml(cn.reason)}</div>
  <div class="dashed"></div>
  <div class="center" style="font-size:10px;color:#475569;">
    Customer Signature: ___________________
  </div>
  <script>window.onload=function(){window.focus();window.print();};</script>
</body>
</html>`);
  popup.document.close();
}

export function printVoidSlipWindow(
  v: LastVoidSlip,
  opts: {
    storeName: string;
    printerLifecycle: PrinterLifecycleState;
    brandAppName?: string;
  },
) {
  const popup = window.open("", "_blank", "width=380,height=520");
  if (!popup) return;
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const { pageSize, contentWidth } = paperWidthToPrintCss(opts.printerLifecycle.posPaperMm);
  popup.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Void Slip - ${escHtml(v.saleNumber)}</title>
  <style>
    @page { size: ${pageSize}; margin: 3mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: ${contentWidth}; margin: 0 auto; color: #0f172a; font-size: 11.5px; line-height: 1.4; }
    .center { text-align: center; }
    .dashed { border-top: 1px dashed #64748b; margin: 7px 0; }
  </style>
</head>
<body>
  <div class="center" style="border:2px solid #0f172a;padding:5px;font-weight:700;font-size:12px;margin-bottom:6px;">
    *** VOID CONFIRMATION SLIP ***
  </div>
  <div class="center">
    <div style="font-size:14px;font-weight:700;">${escHtml(opts.storeName || fallbackStore)}</div>
    <div style="font-size:11px;margin-top:4px;">Voided Bill: <strong>${escHtml(v.saleNumber)}</strong></div>
    <div style="font-size:10.5px;color:#475569;">Voided At: ${escHtml(new Date(v.voidedAt).toLocaleString("en-IN"))}</div>
  </div>
  <div class="dashed"></div>
  <div style="font-size:11px;"><strong>Reason:</strong> ${escHtml(v.reason)}</div>
  <div class="dashed"></div>
  <div class="center" style="font-size:10px;color:#475569;">
    Supervisor Sign: ___________________
  </div>
  <script>window.onload=function(){window.focus();window.print();};</script>
</body>
</html>`);
  popup.document.close();
}

export function printShiftReportWindow(opts: {
  shiftSummary: ShiftSummary | null;
  storeName: string;
  paperWidth: "80mm" | "58mm";
  brandAppName?: string;
  zClose?: {
    closingCashPaise?: number;
    expectedCashPaise?: number;
    differencePaise?: number;
    isZReport?: boolean;
  };
}) {
  const { shiftSummary, storeName, paperWidth, zClose } = opts;
  const fallbackBrand = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const printWindow = window.open("", "_blank", "width=400,height=600");
  if (!printWindow) return;
  const isZ = Boolean(zClose?.isZReport);
  const dateStr = shiftSummary?.opened_at
    ? new Date(shiftSummary.opened_at).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Today";
  const paymentRows = (shiftSummary?.by_payment_method ?? [
    { method: "Cash", count: 0, total_paise: 0 },
  ])
    .map(
      (m) =>
        `<div style="display:flex;justify-content:space-between;margin:3px 0;"><span>${escHtml(m.method)} (${m.count})</span><span>${escHtml(formatInr(m.total_paise))}</span></div>`,
    )
    .join("");
  const expectedPaise =
    zClose?.expectedCashPaise ?? shiftSummary?.cash_drawer?.expected_paise ?? 0;
  const zCloseSection = isZ
    ? `<div class="row"><span>Counted Cash</span><span>${escHtml(formatInr(zClose?.closingCashPaise ?? 0))}</span></div>
         <div class="row bold"><span>Variance</span><span>${escHtml(formatInr(zClose?.differencePaise ?? 0))}</span></div>`
    : "";

  const content = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${isZ ? "Shift Close Z-Report" : "Shift Summary Report"}</title>
  <style>
    @page { size: ${paperWidth} auto; margin: 3mm; }
    body { font-family: monospace; padding: 15px; font-size: 13px; line-height: 1.4; color: #111; max-width: ${paperWidth === "58mm" ? "210px" : "320px"}; margin: 0 auto; }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .line { border-bottom: 1px dashed #444; margin: 8px 0; }
    .row { display: flex; justify-content: space-between; margin: 3px 0; }
    .large { font-size: 20px; font-weight: bold; margin: 6px 0; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="center bold" style="font-size: 15px;">${isZ ? "SHIFT CLOSE Z-REPORT" : "SHIFT SUMMARY (X-REPORT)"}</div>
  <div class="center">${escHtml(storeName || fallbackBrand)}</div>
  <div class="center" style="font-size: 11px; color: #555;">Opened ${escHtml(dateStr)} · ${escHtml(shiftSummary?.opened_by_name || "Staff")}</div>
  ${isZ ? `<div class="center" style="font-size: 11px; color: #555;">Closed ${escHtml(new Date().toLocaleString("en-IN"))}</div>` : ""}
  <div class="line"></div>
  <div class="bold" style="font-size: 11px; text-transform: uppercase;">SALES THIS SHIFT</div>
  <div class="large">${escHtml(formatInr(shiftSummary?.sales_this_shift_paise ?? 0))}</div>
  <div style="font-size: 11px; color: #555;">${shiftSummary?.paid_orders_count ?? 0} paid orders · ${shiftSummary?.unpaid_orders_count ?? 0} unpaid (${escHtml(formatInr(shiftSummary?.unpaid_orders_paise ?? 0))})</div>
  <div class="line"></div>
  <div class="bold" style="font-size: 11px; text-transform: uppercase;">BY PAYMENT METHOD</div>
  ${paymentRows}
  <div class="line"></div>
  <div class="bold" style="font-size: 11px; text-transform: uppercase;">BREAKDOWN</div>
  <div class="row"><span>Discount</span><span>${escHtml(formatInr(shiftSummary?.breakdown?.discount_paise ?? 0))}</span></div>
  <div class="row"><span>Tax</span><span>${escHtml(formatInr(shiftSummary?.breakdown?.tax_paise ?? 0))}</span></div>
  <div class="row"><span>Service charge</span><span>${escHtml(formatInr(shiftSummary?.breakdown?.service_charge_paise ?? 0))}</span></div>
  <div class="row"><span>Delivery (${shiftSummary?.breakdown?.delivery_count ?? 0})</span><span>${escHtml(formatInr(shiftSummary?.breakdown?.delivery_paise ?? 0))}</span></div>
  <div class="row"><span>Refunds (${shiftSummary?.breakdown?.refunds_count ?? 0})</span><span>${escHtml(formatInr(shiftSummary?.breakdown?.refunds_paise ?? 0))}</span></div>
  <div class="line"></div>
  <div class="bold" style="font-size: 11px; text-transform: uppercase;">CASH DRAWER</div>
  <div class="row"><span>Opening balance</span><span>${escHtml(formatInr(shiftSummary?.cash_drawer?.opening_paise ?? 0))}</span></div>
  <div class="row"><span>+ Cash sales</span><span>${escHtml(formatInr(shiftSummary?.cash_drawer?.cash_sales_paise ?? 0))}</span></div>
  <div class="row bold" style="font-size: 14px; margin-top: 6px;"><span>Expected in drawer</span><span>${escHtml(formatInr(expectedPaise))}</span></div>
  ${zCloseSection}
  <div class="line"></div>
  <div class="center" style="font-size: 10px; margin-top: 15px; color: #777;">${escHtml(fallbackBrand)} Management Platform</div>
</body>
</html>`;
  printWindow.document.write(content);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => {
    printWindow.print();
    printWindow.close();
  }, 300);
}

export function printScaleLabelWindow(
  item: Item,
  weightKg: number,
  opts: {
    scaleConfig: WeighingScaleConfig;
    storeName: string;
    brandAppName?: string;
  },
) {
  const { scaleConfig, storeName } = opts;
  const fallbackStore = opts.brandAppName || DEFAULT_BRAND_CONFIG.app_name;
  const totalAmountPaise = Math.round(item.paise * weightKg);
  const { code: barcodeValue, symbology } = buildScaleBarcodeValue(
    item.plu || "",
    item.sku,
    weightKg,
    totalAmountPaise,
    scaleConfig,
  );
  const barcodeSvg = renderBarcodeSvgString(barcodeValue, symbology, 42);
  const labelW = Number(scaleConfig.labelWidthMm) || 50;
  const labelH = Number(scaleConfig.labelHeightMm) || 38;
  const packedAt = new Date().toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const printWindow = window.open("", "_blank", "width=400,height=340");
  if (!printWindow) return;
  const content = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Weighed Item Label - ${escHtml(item.name)}</title>
  <style>
    @page { size: ${labelW}mm ${labelH}mm; margin: 1.5mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; width: ${labelW}mm; padding: 2mm 2.5mm; text-align: center; margin: 0 auto; color: #0f172a; }
    .store { font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; color: #334155; margin-bottom: 1.5px; }
    .name { font-size: 12px; font-weight: 800; color: #000; line-height: 1.15; margin-bottom: 2px; }
    .meta { display: flex; justify-content: space-between; font-size: 9.5px; margin: 2px 0; font-weight: 600; color: #334155; border-top: 1px dashed #94a3b8; padding-top: 2px; }
    .price-row { display: flex; justify-content: space-between; align-items: baseline; margin: 2px 2px 3px; }
    .packed { font-size: 8px; color: #475569; font-weight: 500; }
    .price { font-size: 14px; font-weight: 900; color: #000; }
    .barcode-box { margin: 2px auto 0; max-width: 94%; }
    .barcode-val { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; font-weight: 700; letter-spacing: 1.4px; margin-top: 1.5px; }
    @media print { body { padding: 1.5mm; } }
  </style>
</head>
<body>
  ${scaleConfig.showStoreName ? `<div class="store">${escHtml(storeName || fallbackStore)}</div>` : ""}
  <div class="name">${escHtml(item.name)}${item.plu ? ` <span style="font-size:9px;color:#475569">(PLU ${escHtml(item.plu)})</span>` : ""}</div>
  <div class="meta">
    <span>Net Wt: ${escHtml(weightKg.toFixed(3))} kg</span>
    <span>Rate: ₹${escHtml((item.paise / 100).toFixed(2))}/kg</span>
  </div>
  <div class="price-row">
    ${scaleConfig.showPackedDateTime ? `<span class="packed">PKD: ${escHtml(packedAt)}</span>` : `<span></span>`}
    <span class="price">₹${escHtml((totalAmountPaise / 100).toFixed(2))}</span>
  </div>
  <div class="barcode-box">${barcodeSvg}</div>
  <div class="barcode-val">${escHtml(barcodeValue)}</div>
  <script>
    window.onload = function() {
      window.focus();
      window.print();
      setTimeout(function() { window.close(); }, 450);
    };
  </script>
</body>
</html>`;
  printWindow.document.write(content);
  printWindow.document.close();
}

export function posDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("selfx-pos", 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("outbox")) {
        request.result.createObjectStore("outbox", { keyPath: "client_uuid" });
      }
      if (!request.result.objectStoreNames.contains("catalog")) {
        request.result.createObjectStore("catalog", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveOutbox(sale: ParkedSale): Promise<void> {
  const db = await posDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(sale);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function readOutbox(): Promise<ParkedSale[]> {
  const db = await posDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readonly");
    const request = tx.objectStore("outbox").getAll();
    request.onsuccess = () => resolve(request.result as ParkedSale[]);
    request.onerror = () => reject(request.error);
  });
}

export async function clearOutbox(): Promise<void> {
  const db = await posDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function cacheCatalogLocally(items: Item[]): Promise<void> {
  try {
    const db = await posDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("catalog", "readwrite");
      const store = tx.objectStore("catalog");
      store.clear();
      items.forEach((item) => store.put(item));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadCachedCatalog(): Promise<Item[]> {
  try {
    const db = await posDb();
    return new Promise((resolve) => {
      const tx = db.transaction("catalog", "readonly");
      const req = tx.objectStore("catalog").getAll();
      req.onsuccess = () => resolve((req.result as Item[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

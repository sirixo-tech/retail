"use client";

import {
  DateTimeRangePicker,
  notify,
  resolveDateTimePreset,
  type DateTimeRangeValue,
} from "@selfx/ui";
import {
  BarChart3,
  Clock,
  CreditCard,
  FolderTree,
  LayoutGrid,
  ListOrdered,
  Percent,
  Printer,
  RotateCcw,
  Store,
  User,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

interface CustomerOption {
  id: string;
  name: string;
  phone?: string;
}

interface ReportCardSpec {
  id: string;
  title: string;
  description: string;
  badge?: string;
  icon: ReactNode;
}

const RETAIL_POS_REPORTS: ReportCardSpec[] = [
  {
    id: "sales-summary",
    title: "Sales summary",
    description: "Orders, items sold, average ticket, tax, discounts, and net sales.",
    icon: <LayoutGrid size={16} />,
  },
  {
    id: "terminal-consolidated",
    title: "Terminal bill consolidated",
    description: "Payment method totals with grand total for the selected period.",
    icon: <CreditCard size={16} />,
  },
  {
    id: "item-wise",
    title: "Item wise report",
    description: "Item SKUs, quantities sold, and sales amount in a compact list.",
    icon: <ListOrdered size={16} />,
  },
  {
    id: "category-wise",
    title: "Category wise",
    description: "Quantity and sales total broken down by retail category.",
    icon: <FolderTree size={16} />,
  },
  {
    id: "sales-channel",
    title: "Sales channel",
    description: "POS Counter, Kiosk, and Online Store channel totals.",
    icon: <Store size={16} />,
  },
  {
    id: "tax-summary",
    title: "Tax (GST) summary",
    description: "Collected CGST, SGST, and IGST by rate and HSN with period totals.",
    icon: <Percent size={16} />,
  },
  {
    id: "shift-report",
    title: "Shift report",
    badge: "Current shift",
    description: "X report for the open shift, or Z report for the last closed shift.",
    icon: <Clock size={16} />,
  },
  {
    id: "returns-voids",
    title: "Returns & voids",
    description: "Credit notes, voided bills, totals, and cancellation reasons.",
    icon: <RotateCcw size={16} />,
  },
];

function escHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInrPaise(paise: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);
}

function formatPlainInr(paise: number, signed = false): string {
  const num = Number(paise || 0);
  const sign = signed && num > 0 ? "+" : num < 0 ? "-" : "";
  return `${sign}Rs.${(Math.abs(num) / 100).toFixed(2)}`;
}

function readCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function buildReportPlainLines(
  type: string,
  title: string,
  storeName: string,
  period: string,
  customerName: string | undefined,
  data: any,
  cols: number,
): string[] {
  const pad = (left: string, right: string) => {
    const l = left.slice(0, Math.max(4, cols - right.length - 1));
    const spaces = Math.max(1, cols - l.length - right.length);
    return `${l}${" ".repeat(spaces)}${right}`;
  };
  const sep = "-".repeat(cols);
  const lines: string[] = [
    storeName.toUpperCase(),
    title.toUpperCase(),
    period,
    ...(customerName ? [`Customer: ${customerName}`] : []),
    sep,
  ];

  if (type === "sales-summary") {
    lines.push(pad("Bills", String(data.bills_count ?? 0)));
    lines.push(pad("Items Sold", String(data.items_sold_qty ?? 0)));
    lines.push(pad("Avg Ticket", formatPlainInr(data.avg_ticket_paise ?? 0)));
    lines.push(pad("Subtotal", formatPlainInr(data.subtotal_paise ?? 0)));
    lines.push(pad("Discounts", `-${formatPlainInr(data.discount_paise ?? 0)}`));
    lines.push(pad("Tax (GST)", formatPlainInr(data.tax_paise ?? 0)));
    lines.push(pad("Returns", `-${formatPlainInr(data.returns_paise ?? 0)}`));
    lines.push(sep);
    lines.push(pad("NET SALES", formatPlainInr(data.net_sales_paise ?? 0)));
  } else if (type === "terminal-consolidated") {
    for (const m of data.methods ?? []) {
      lines.push(pad(`${m.method} (${m.count})`, formatPlainInr(m.amount_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("GRAND TOTAL", formatPlainInr(data.grand_total_paise ?? 0)));
  } else if (type === "item-wise") {
    for (const it of data.items ?? []) {
      lines.push(pad(`${it.name} x${it.qty}`, formatPlainInr(it.total_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("TOTAL", formatPlainInr(data.total_paise ?? 0)));
  } else if (type === "category-wise") {
    for (const c of data.categories ?? []) {
      lines.push(pad(`${c.category} (${c.qty})`, formatPlainInr(c.total_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("TOTAL", formatPlainInr(data.total_paise ?? 0)));
  } else if (type === "sales-channel") {
    for (const c of data.channels ?? []) {
      lines.push(pad(`${c.channel} (${c.orders})`, formatPlainInr(c.total_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("TOTAL", formatPlainInr(data.grand_total_paise ?? 0)));
  } else if (type === "tax-summary") {
    for (const s of data.slabs ?? []) {
      lines.push(pad(`GST ${s.rate_percent}% ${s.hsn || ""}`.trim(), formatPlainInr(s.total_tax_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("TOTAL TAX", formatPlainInr(data.total_tax_paise ?? 0)));
  } else if (type === "shift-report" && data.shift) {
    const s = data.shift;
    const cashPay = (s.payments ?? [])
      .filter((p: any) => String(p.method || "").toLowerCase() === "cash")
      .reduce((acc: number, p: any) => acc + Number(p.amount_paise ?? 0), 0);
    const actualCash = s.actual_cash_paise ?? s.closing_cash_paise ?? null;
    const expectedCash =
      s.expected_cash_paise ??
      Number(s.opening_cash_paise ?? 0) + cashPay + Number(s.paid_in_paise ?? 0) - Number(s.paid_out_paise ?? 0);
    const variance =
      s.variance_paise ??
      s.difference_paise ??
      (actualCash !== null ? Number(actualCash) - Number(expectedCash) : null);

    lines.push(pad("Report Type", `${data.report_kind || "Z"}-REPORT`));
    lines.push(pad("Status", String(s.status ?? "")));
    lines.push(pad("Bills", String(s.bills_count ?? 0)));
    lines.push(pad("Total Sales", formatPlainInr(s.total_sales_paise ?? 0)));
    lines.push(pad("Discounts", `-${formatPlainInr(s.discount_paise ?? 0)}`));
    lines.push(pad("Tax (GST)", formatPlainInr(s.tax_paise ?? 0)));
    lines.push(sep);
    for (const p of s.payments ?? []) {
      lines.push(pad(String(p.method || "").toUpperCase(), formatPlainInr(p.amount_paise ?? 0)));
    }
    lines.push(sep);
    lines.push(pad("Opening Cash", formatPlainInr(s.opening_cash_paise ?? 0)));
    lines.push(pad("Expected Cash", formatPlainInr(expectedCash)));
    if (actualCash !== null) {
      lines.push(pad("Actual Cash", formatPlainInr(actualCash)));
    }
    if (variance !== null) {
      lines.push(pad("Cash Variance", formatPlainInr(variance, true)));
    }
  } else {
    lines.push(pad(`Voided Bills (${data.voids_count ?? 0})`, formatPlainInr(data.voids_total_paise ?? 0)));
    lines.push(pad(`Returns (${data.returns_count ?? 0})`, formatPlainInr(data.returns_total_paise ?? 0)));
  }

  lines.push(sep);
  lines.push(`Printed ${new Date().toLocaleString("en-IN")}`);
  return lines;
}

function encodeEscPosLinesBase64(lines: string[]): string {
  const bytes: number[] = [0x1b, 0x40]; // ESC @ init
  const text = `${lines.join("\n")}\n\n\n`;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes.push(code < 128 ? code : 0x20);
  }
  bytes.push(0x1d, 0x56, 0x42, 0x00); // GS V B 0 partial cut
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

/**
 * POS Print Report Modal matching Images 11 & 12 (Part G).
 * Retail-only 8-report suite (no Dine-in), custom Date + Time range picker,
 * customer selector, Thermal (58/80mm) vs Browser print, and printer status footer.
 */
export function PosReportsModal({
  open,
  onClose,
  storeId,
  storeName,
}: {
  open: boolean;
  onClose: () => void;
  storeId: string;
  storeName?: string;
}) {
  const [range, setRange] = useState<DateTimeRangeValue>(() => resolveDateTimePreset("today"));
  const [excludeInvalid, setExcludeInvalid] = useState(true);
  const [printMode, setPrintMode] = useState<"thermal" | "browser">("thermal");
  const [paperWidth, setPaperWidth] = useState<"80mm" | "58mm">("80mm");
  const [customerId, setCustomerId] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [printerOnline, setPrinterOnline] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch("/api/v1/customers?per_page=100", { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const list = body?.data?.customers ?? body?.data ?? [];
        if (Array.isArray(list)) {
          setCustomers(list.map((c: any) => ({ id: c.id, name: c.name || c.phone || "Customer", phone: c.phone })));
        }
      })
      .catch(() => {});

    fetch("http://127.0.0.1:27182/status")
      .then((r) => setPrinterOnline(r.ok))
      .catch(() => setPrinterOnline(false));
  }, [open]);

  if (!open) return null;

  async function handlePrint(reportSpec: ReportCardSpec) {
    setPrintingId(reportSpec.id);
    setError(null);
    try {
      const params = new URLSearchParams({
        from: `${range.fromDate}T${range.fromTime || "00:00"}:00`,
        to: `${range.toDate}T${range.toTime || "23:59"}:59`,
        exclude_invalid: excludeInvalid ? "1" : "0",
        store_id: storeId,
      });
      if (customerId) params.set("customer_id", customerId);

      const res = await fetch(`/api/v1/pos/reports/${reportSpec.id}?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error?.message ?? "Failed to generate report.");
        return;
      }

      const data = body?.data?.report ?? {};
      const widthCss = paperWidth === "58mm" ? "58mm" : "80mm";
      const rowsHtml = renderReportHtmlRows(reportSpec.id, data);
      const selectedCust = customers.find((c) => c.id === customerId);
      const periodLabel = `${range.fromDate} ${range.fromTime} -> ${range.toDate} ${range.toTime}`;

      if (printMode === "thermal") {
        const cols = paperWidth === "58mm" ? 32 : 42;
        const plainLines = buildReportPlainLines(
          reportSpec.id,
          reportSpec.title,
          storeName || "Retail Store",
          periodLabel,
          selectedCust?.name,
          data,
          cols,
        );
        const escPosBase64 = encodeEscPosLinesBase64(plainLines);

        // 1. Try local Print Agent directly when online
        if (printerOnline) {
          try {
            const agentRes = await fetch("http://127.0.0.1:27182/print", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                format: "escpos",
                data: escPosBase64,
                cut: "partial",
                paper_width_mm: paperWidth === "58mm" ? 58 : 80,
              }),
            });
            if (agentRes.ok) {
              notify.success(`${reportSpec.title} sent to thermal printer.`);
              return;
            }
          } catch {
            // Fall through to cloud Print Queue / browser print
          }
        }

        // 2. Try cloud Print Job queue if store has a paired thermal printer
        if (storeId) {
          try {
            const printersRes = await fetch(`/api/v1/printers?store_id=${encodeURIComponent(storeId)}`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            const printersJson = printersRes.ok ? await printersRes.json().catch(() => null) : null;
            const pairedPrinters = Array.isArray(printersJson?.data)
              ? printersJson.data.filter((p: any) => p.is_active !== false)
              : [];
            if (pairedPrinters.length > 0) {
              const jobRes = await fetch("/api/v1/print-jobs", {
                method: "POST",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  "Content-Type": "application/json",
                  "X-XSRF-TOKEN": readCsrfToken(),
                },
                body: JSON.stringify({
                  kind: "receipt",
                  store_id: storeId,
                  purpose: reportSpec.id === "shift-report" ? "z_report" : "report",
                  cut: "partial",
                  command_plan: {
                    format: "escpos",
                    data: escPosBase64,
                    metadata: {
                      report_id: reportSpec.id,
                      report_title: reportSpec.title,
                      paper_width_mm: paperWidth === "58mm" ? 58 : 80,
                    },
                  },
                }),
              });
              if (jobRes.ok) {
                notify.success(`${reportSpec.title} queued to thermal print agent.`);
                return;
              }
            }
          } catch {
            // Fall through to browser print
          }
        }
      }

      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(reportSpec.title)}</title>
<style>
  @page { margin: 4mm; size: ${printMode === "thermal" ? `${widthCss} auto` : "A4"}; }
  body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; width: ${printMode === "thermal" ? widthCss : "100%"}; max-width: ${printMode === "thermal" ? widthCss : "680px"}; margin: 0 auto; font-size: ${paperWidth === "58mm" ? "11px" : "12px"}; color: #000; }
  h1 { font-size: 14px; text-align: center; margin: 0 0 4px; text-transform: uppercase; }
  .meta { text-align: center; font-size: 10.5px; margin-bottom: 8px; border-bottom: 1px dashed #000; padding-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { padding: 3px 0; text-align: left; }
  th:last-child, td:last-child { text-align: right; }
  .rule { border-top: 1px dashed #000; margin: 6px 0; }
  .bold { font-weight: 700; }
</style></head><body>
  <h1>${escHtml(storeName || "Retail Store")}</h1>
  <div class="meta">
    <div class="bold">${escHtml(reportSpec.title.toUpperCase())}</div>
    <div>${escHtml(range.fromDate)} ${escHtml(range.fromTime)} → ${escHtml(range.toDate)} ${escHtml(range.toTime)}</div>
    ${selectedCust ? `<div>Customer: ${escHtml(selectedCust.name)}</div>` : ""}
  </div>
  ${rowsHtml}
  <div class="rule"></div>
  <div style="text-align:center;font-size:10px;">Printed ${escHtml(new Date().toLocaleString("en-IN"))}</div>
</body></html>`;

      const win = window.open("", "_blank", "width=420,height=640");
      if (!win) {
        notify.error("Pop-up blocked. Please allow pop-ups to print reports.");
        setError("Pop-up blocked. Please allow pop-ups to print reports.");
        return;
      }
      win.document.write(html);
      win.document.close();
      win.focus();
      setTimeout(() => win.print(), 250);
    } finally {
      setPrintingId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink text-surface">
              <BarChart3 size={18} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Print report</h2>
              <p className="text-xs text-muted">Pick a period, filter optionally by customer, then print a retail POS report.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close reports modal" className="rounded-lg p-1.5 text-muted hover:text-ink cursor-pointer">
            <X size={16} />
          </button>
        </div>

        {/* Controls & Report Cards */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Period</div>
            <DateTimeRangePicker value={range} onChange={setRange} />
            <div className="mt-1.5 text-[11.5px] text-muted">
              Selected: <span className="font-medium text-ink">{range.fromDate} {range.fromTime}</span> →{" "}
              <span className="font-medium text-ink">{range.toDate} {range.toTime}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 px-3.5 py-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={excludeInvalid}
                onChange={(e) => setExcludeInvalid(e.target.checked)}
              />
              <span>Exclude drafts, failed, cancelled &amp; abandoned</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-[11.5px] text-muted">Print with</span>
              <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs">
                {(["thermal", "browser"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPrintMode(m)}
                    className={`rounded-md px-2.5 py-1 capitalize font-medium cursor-pointer ${
                      printMode === m ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              {printMode === "thermal" && (
                <select
                  value={paperWidth}
                  onChange={(e) => setPaperWidth(e.target.value as "80mm" | "58mm")}
                  className="h-7 rounded-lg border border-line bg-surface px-2 text-xs text-ink"
                >
                  <option value="80mm">80mm</option>
                  <option value="58mm">58mm</option>
                </select>
              )}
            </div>
          </div>

          {/* Customer Filter */}
          <div className="flex items-center gap-2">
            <User size={14} className="text-muted shrink-0" />
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="h-9 flex-1 rounded-xl border border-line bg-bg px-3 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.phone ? `(${c.phone})` : ""}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Reports</div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {RETAIL_POS_REPORTS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={printingId !== null}
                  onClick={() => void handlePrint(r)}
                  className="group flex items-start justify-between gap-2.5 rounded-xl border border-line bg-surface p-3.5 text-left transition hover:border-accent/60 hover:bg-accent-soft/20 disabled:opacity-50 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-bg text-ink group-hover:bg-accent-soft group-hover:text-accent">
                      {r.icon}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-ink">{r.title}</span>
                        {r.badge && (
                          <span className="rounded bg-bg px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            {r.badge}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{r.description}</p>
                    </div>
                  </div>
                  <Printer
                    size={15}
                    className={`mt-1 shrink-0 ${printingId === r.id ? "animate-pulse text-accent" : "text-muted group-hover:text-accent"}`}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Printer Status Footer matching Image 11 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-bg/50 px-5 py-2.5 text-[11.5px] text-muted">
          <div className="flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                printerOnline ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
            <span>
              {printerOnline
                ? `Thermal printer ready · ${storeName || "POS"}`
                : "Local print agent offline · Browser print fallback ready"}
            </span>
          </div>
          <span>Browser print opens a print-ready {paperWidth} thermal layout.</span>
        </div>
      </div>
    </div>
  );
}

function renderReportHtmlRows(type: string, data: any): string {
  if (type === "sales-summary") {
    return `<table>
      <tr><td>Bills</td><td>${escHtml(data.bills_count ?? 0)}</td></tr>
      <tr><td>Items Sold</td><td>${escHtml(data.items_sold_qty ?? 0)}</td></tr>
      <tr><td>Avg Ticket</td><td>${escHtml(formatInrPaise(data.avg_ticket_paise ?? 0))}</td></tr>
      <tr><td>Subtotal</td><td>${escHtml(formatInrPaise(data.subtotal_paise ?? 0))}</td></tr>
      <tr><td>Discounts</td><td>-${escHtml(formatInrPaise(data.discount_paise ?? 0))}</td></tr>
      <tr><td>Tax (GST)</td><td>${escHtml(formatInrPaise(data.tax_paise ?? 0))}</td></tr>
      <tr><td>Returns</td><td>-${escHtml(formatInrPaise(data.returns_paise ?? 0))}</td></tr>
      <tr class="bold"><td>NET SALES</td><td>${escHtml(formatInrPaise(data.net_sales_paise ?? 0))}</td></tr>
    </table>`;
  }
  if (type === "terminal-consolidated") {
    const rows = (data.methods ?? [])
      .map((m: any) => `<tr><td>${escHtml(m.method)} (${escHtml(m.count)})</td><td>${escHtml(formatInrPaise(m.amount_paise))}</td></tr>`)
      .join("");
    return `<table>${rows}<tr class="bold"><td>GRAND TOTAL</td><td>${escHtml(formatInrPaise(data.grand_total_paise ?? 0))}</td></tr></table>`;
  }
  if (type === "item-wise") {
    const rows = (data.items ?? [])
      .map((it: any) => `<tr><td>${escHtml(it.name)} x${escHtml(it.qty)}</td><td>${escHtml(formatInrPaise(it.total_paise))}</td></tr>`)
      .join("");
    return `<table>${rows}<tr class="bold"><td>TOTAL</td><td>${escHtml(formatInrPaise(data.total_paise ?? 0))}</td></tr></table>`;
  }
  if (type === "category-wise") {
    const rows = (data.categories ?? [])
      .map((c: any) => `<tr><td>${escHtml(c.category)} (${escHtml(c.qty)})</td><td>${escHtml(formatInrPaise(c.total_paise))}</td></tr>`)
      .join("");
    return `<table>${rows}<tr class="bold"><td>TOTAL</td><td>${escHtml(formatInrPaise(data.total_paise ?? 0))}</td></tr></table>`;
  }
  if (type === "sales-channel") {
    const rows = (data.channels ?? [])
      .map((c: any) => `<tr><td>${escHtml(c.channel)} (${escHtml(c.orders)})</td><td>${escHtml(formatInrPaise(c.total_paise))}</td></tr>`)
      .join("");
    return `<table>${rows}<tr class="bold"><td>TOTAL</td><td>${escHtml(formatInrPaise(data.grand_total_paise ?? 0))}</td></tr></table>`;
  }
  if (type === "tax-summary") {
    const rows = (data.slabs ?? [])
      .map((s: any) => `<tr><td>GST ${escHtml(s.rate_percent)}% ${s.hsn ? `(${escHtml(s.hsn)})` : ""}</td><td>${escHtml(formatInrPaise(s.total_tax_paise))}</td></tr>`)
      .join("");
    return `<table>${rows}<tr class="bold"><td>TOTAL TAX</td><td>${escHtml(formatInrPaise(data.total_tax_paise ?? 0))}</td></tr></table>`;
  }
  if (type === "shift-report") {
    const s = data.shift;
    if (!s) return "<p>No shift found for this period.</p>";
    const cashPay = (s.payments ?? [])
      .filter((p: any) => String(p.method || "").toLowerCase() === "cash")
      .reduce((acc: number, p: any) => acc + Number(p.amount_paise ?? 0), 0);
    const actualCashPaise = s.actual_cash_paise ?? s.closing_cash_paise ?? null;
    const expectedCashPaise =
      s.expected_cash_paise ??
      Number(s.opening_cash_paise ?? 0) +
        cashPay +
        Number(s.paid_in_paise ?? 0) -
        Number(s.paid_out_paise ?? 0);
    const variancePaise =
      s.variance_paise ??
      s.difference_paise ??
      (actualCashPaise !== null ? Number(actualCashPaise) - Number(expectedCashPaise) : null);
    const payRows = (s.payments ?? [])
      .map((p: any) => `<tr><td>${escHtml(String(p.method || "").toUpperCase())}</td><td>${escHtml(formatInrPaise(p.amount_paise))}</td></tr>`)
      .join("");
    const varianceFormatted =
      variancePaise === null
        ? null
        : `${variancePaise > 0 ? "+" : variancePaise < 0 ? "-" : ""}${formatInrPaise(Math.abs(variancePaise))}`;
    return `<table>
      <tr class="bold"><td>Report Type</td><td>${escHtml(data.report_kind)}-REPORT</td></tr>
      <tr><td>Status</td><td>${escHtml(s.status)}</td></tr>
      <tr><td>Bills</td><td>${escHtml(s.bills_count ?? 0)}</td></tr>
      <tr class="bold"><td>Total Sales</td><td>${escHtml(formatInrPaise(s.total_sales_paise ?? 0))}</td></tr>
      <tr><td>Discounts</td><td>-${escHtml(formatInrPaise(s.discount_paise ?? 0))}</td></tr>
      <tr><td>Tax (GST)</td><td>${escHtml(formatInrPaise(s.tax_paise ?? 0))}</td></tr>
    </table>
    <div class="rule"></div>
    <table>${payRows}</table>
    <div class="rule"></div>
    <table>
      <tr><td>Opening Cash</td><td>${escHtml(formatInrPaise(s.opening_cash_paise ?? 0))}</td></tr>
      <tr><td>Expected Cash</td><td>${escHtml(formatInrPaise(expectedCashPaise))}</td></tr>
      ${actualCashPaise !== null ? `<tr class="bold"><td>Actual Cash</td><td>${escHtml(formatInrPaise(actualCashPaise))}</td></tr>` : ""}
      ${varianceFormatted !== null ? `<tr class="bold"><td>Cash Variance</td><td>${escHtml(varianceFormatted)}</td></tr>` : ""}
    </table>`;
  }
  return `<table>
    <tr><td>Voided Bills (${escHtml(data.voids_count ?? 0)})</td><td>${escHtml(formatInrPaise(data.voids_total_paise ?? 0))}</td></tr>
    <tr><td>Returns / Credit Notes (${escHtml(data.returns_count ?? 0)})</td><td>${escHtml(formatInrPaise(data.returns_total_paise ?? 0))}</td></tr>
  </table>`;
}

import { formatDateTimeIST, todayDateIST } from "@selfx/types";

export interface ReportPrintPreferences {
  default_range: "today" | "7d" | "30d" | "90d" | "mtd" | "ytd";
  default_export_format: "csv" | "xlsx" | "pdf" | "json";
  include_tax_breakdown: boolean;
  include_cancelled_orders: boolean;
  include_zero_stock: boolean;
  dead_stock_days: number;
  aging_buckets: string;
  cost_valuation_method: "weighted_average" | "fifo";
  scheduled_digest_email: string;
  scheduled_digest_frequency: "off" | "daily" | "weekly" | "monthly";
  // Print & PDF Layout
  print_paper_size: "A4" | "Letter" | "Legal";
  print_orientation: "auto" | "portrait" | "landscape";
  print_margins: "compact" | "normal" | "wide";
  print_density: "compact" | "comfortable";
  print_show_logo: boolean;
  print_show_gstin: boolean;
  print_show_filters: boolean;
  print_repeat_headers: boolean;
  print_show_signatory: boolean;
  print_footer_note: string;
}

export const DEFAULT_REPORT_PREFERENCES: ReportPrintPreferences = {
  default_range: "30d",
  default_export_format: "csv",
  include_tax_breakdown: true,
  include_cancelled_orders: false,
  include_zero_stock: false,
  dead_stock_days: 90,
  aging_buckets: "0-30, 31-60, 61-90, 90+",
  cost_valuation_method: "weighted_average",
  scheduled_digest_email: "",
  scheduled_digest_frequency: "weekly",
  print_paper_size: "A4",
  print_orientation: "auto",
  print_margins: "normal",
  print_density: "comfortable",
  print_show_logo: true,
  print_show_gstin: true,
  print_show_filters: true,
  print_repeat_headers: true,
  print_show_signatory: false,
  print_footer_note: `System-generated report — ${process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail Platform"}`,
};

export interface ReportTableSection {
  heading?: string;
  headers: string[];
  rows: string[][];
}

export interface ReportKpiItem {
  label: string;
  value: string;
}

export interface ReportExportPayload {
  title: string;
  subtitle?: string;
  slug: string;
  dateRangeLabel?: string;
  filterSummary?: string[];
  tenantName?: string;
  storeName?: string;
  gstin?: string;
  logoUrl?: string;
  kpis?: ReportKpiItem[];
  sections: ReportTableSection[];
  prefs?: Partial<ReportPrintPreferences>;
}

function cleanText(raw: string | null | undefined): string {
  return (raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const FORMULA_INJECTION_RE = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CSV & Excel SpreadsheetML)
 * by prefixing cells beginning with =, +, -, @, tab, or CR with a single quote.
 */
export function sanitizeSpreadsheetCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  return FORMULA_INJECTION_RE.test(s) ? `'${s}` : s;
}

function csvCell(val: string): string {
  const s = sanitizeSpreadsheetCell(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function isNumericDisplay(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return false;
  return /^[+-]?[₹$€£]?\s?\d[\d,]*(?:\.\d+)?%?$/.test(trimmed);
}

function parseRawNumber(val: string): number | null {
  const trimmed = val.trim();
  if (!/^[+-]?\d[\d,]*(?:\.\d+)?$/.test(trimmed)) return null;
  const n = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/**
 * Extracts all visible tables and KPI cards from the active report DOM container.
 * Works across all 16+ report tabs (including BRD & Advanced views).
 */
export function extractReportFromDom(container: HTMLElement | null): {
  kpis: ReportKpiItem[];
  sections: ReportTableSection[];
} {
  if (!container) return { kpis: [], sections: [] };

  const kpis: ReportKpiItem[] = [];
  const kpiNodes = container.querySelectorAll<HTMLElement>("[data-report-kpi]");
  kpiNodes.forEach((el) => {
    if (el.closest('[data-print-hide="true"]')) return;
    const label = cleanText(el.getAttribute("data-kpi-label") || el.querySelector("[data-kpi-label]")?.textContent);
    const value = cleanText(el.getAttribute("data-kpi-value") || el.querySelector("[data-kpi-value]")?.textContent);
    if (label && value) {
      kpis.push({ label, value });
    }
  });

  // Fallback KPI extraction from standard StatCard-like blocks if none explicitly tagged
  if (kpis.length === 0) {
    const statCards = container.querySelectorAll<HTMLElement>(
      ".grid > div.rounded-xl, .grid > div.rounded-2xl, .grid > div.rounded-\\[10px\\]"
    );
    statCards.forEach((card) => {
      if (card.closest("table") || card.closest('[data-print-hide="true"]')) return;
      if (card.querySelector("table, input, select, canvas, svg.recharts-surface")) return;
      const texts = Array.from(card.querySelectorAll("p, span, div"))
        .filter((n) => n.children.length === 0)
        .map((n) => cleanText(n.textContent))
        .filter(Boolean);
      if (texts.length >= 2 && texts.length <= 4 && texts[0].length <= 48 && texts[1].length <= 36) {
        if (!kpis.some((k) => k.label === texts[0])) {
          kpis.push({ label: texts[0], value: texts[1] });
        }
      }
    });
  }

  const sections: ReportTableSection[] = [];
  const tables = container.querySelectorAll<HTMLTableElement>("table");
  tables.forEach((table) => {
    if (table.closest('[data-print-hide="true"]')) return;
    const style = window.getComputedStyle(table);
    if (style.display === "none" || style.visibility === "hidden") return;

    // Look for a nearby heading above this table
    let heading: string | undefined;
    const cardWrapper = table.closest("section, article, .rounded-xl, .rounded-2xl, .rounded-\\[10px\\]") || table.parentElement;
    const headingEl = cardWrapper?.querySelector("h2, h3, h4");
    if (headingEl && !table.contains(headingEl)) {
      heading = cleanText(headingEl.textContent) || undefined;
    }

    const headerCells = Array.from(table.querySelectorAll("thead th, thead td"));
    let headers = headerCells.map((th) => cleanText(th.textContent));

    const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
    const rows: string[][] = [];

    if (headers.length === 0 && bodyRows.length > 0) {
      headers = Array.from(bodyRows[0].querySelectorAll("th, td")).map((c) => cleanText(c.textContent));
    }

    bodyRows.forEach((tr) => {
      const cells = Array.from(tr.querySelectorAll("td, th")).map((c) => cleanText(c.textContent));
      if (cells.length === 0) return;
      // Skip empty-state single-cell rows like "No records found"
      if (cells.length === 1 && headers.length > 1 && /no\s+.*(found|data|record|sale|item)/i.test(cells[0])) {
        return;
      }
      rows.push(cells);
    });

    // Also include tfoot rows if present (totals row)
    const footRows = Array.from(table.querySelectorAll("tfoot tr"));
    footRows.forEach((tr) => {
      const cells = Array.from(tr.querySelectorAll("td, th")).map((c) => cleanText(c.textContent));
      if (cells.length > 0) rows.push(cells);
    });

    if (headers.length > 0 || rows.length > 0) {
      sections.push({ heading, headers, rows });
    }
  });

  return { kpis: kpis.slice(0, 8), sections };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Exports any active report payload to UTF-8 BOM CSV (Excel-safe INR ₹ rendering).
 */
export function exportReportToCsv(payload: ReportExportPayload): boolean {
  const today = todayDateIST();
  const lines: string[] = [];

  lines.push(csvCell(payload.title));
  if (payload.tenantName || payload.storeName) {
    lines.push(
      csvCell(
        [payload.tenantName, payload.storeName, payload.gstin ? `GSTIN: ${payload.gstin}` : ""]
          .filter(Boolean)
          .join(" • ")
      )
    );
  }
  if (payload.dateRangeLabel) {
    lines.push(csvCell(`Period: ${payload.dateRangeLabel}`));
  }
  if (payload.filterSummary && payload.filterSummary.length > 0) {
    lines.push(csvCell(`Filters: ${payload.filterSummary.join(" | ")}`));
  }
  lines.push(csvCell(`Generated: ${formatDateTimeIST(new Date(), { showTzSuffix: true })}`));
  lines.push("");

  if (payload.kpis && payload.kpis.length > 0) {
    lines.push("Summary Metric,Value");
    payload.kpis.forEach((k) => {
      lines.push(`${csvCell(k.label)},${csvCell(k.value)}`);
    });
    lines.push("");
  }

  payload.sections.forEach((sec, idx) => {
    if (idx > 0) lines.push("");
    if (sec.heading) lines.push(csvCell(sec.heading));
    if (sec.headers.length > 0) {
      lines.push(sec.headers.map(csvCell).join(","));
    }
    sec.rows.forEach((row) => {
      lines.push(row.map(csvCell).join(","));
    });
  });

  if (payload.sections.length === 0 && (!payload.kpis || payload.kpis.length === 0)) {
    return false;
  }

  const csvContent = "\uFEFF" + lines.join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  triggerDownload(blob, `${payload.slug}-${today}.csv`);
  return true;
}

/**
 * Exports any active report payload to an Excel-compatible SpreadsheetML workbook (.xls).
 * Preserves bold headers, INR ₹ symbols, numeric types, and multi-section layout.
 */
export function exportReportToExcel(payload: ReportExportPayload): boolean {
  if (payload.sections.length === 0 && (!payload.kpis || payload.kpis.length === 0)) {
    return false;
  }

  const today = todayDateIST();
  const sheetName = payload.title.replace(/[\\/?*[\]:]/g, "").slice(0, 30) || "Report";

  const rowsXml: string[] = [];

  const addRow = (cells: Array<{ value: string; style?: string; numeric?: boolean }>) => {
    const cellsXml = cells
      .map((c) => {
        const num = c.numeric ? parseRawNumber(c.value) : null;
        const type = num !== null ? "Number" : "String";
        const data = num !== null ? String(num) : escapeXml(sanitizeSpreadsheetCell(c.value));
        const styleAttr = c.style ? ` ss:StyleID="${c.style}"` : "";
        return `<Cell${styleAttr}><Data ss:Type="${type}">${data}</Data></Cell>`;
      })
      .join("");
    rowsXml.push(`<Row>${cellsXml}</Row>`);
  };

  addRow([{ value: payload.title, style: "Title" }]);
  const metaParts = [
    payload.tenantName,
    payload.storeName,
    payload.gstin ? `GSTIN: ${payload.gstin}` : "",
    payload.dateRangeLabel ? `Period: ${payload.dateRangeLabel}` : "",
  ].filter(Boolean);
  if (metaParts.length > 0) {
    addRow([{ value: metaParts.join("  |  "), style: "Meta" }]);
  }
  if (payload.filterSummary && payload.filterSummary.length > 0) {
    addRow([{ value: `Filters: ${payload.filterSummary.join(" • ")}`, style: "Meta" }]);
  }
  addRow([{ value: `Generated: ${formatDateTimeIST(new Date(), { showTzSuffix: true })}`, style: "Meta" }]);
  addRow([{ value: "" }]);

  if (payload.kpis && payload.kpis.length > 0) {
    addRow([
      { value: "Summary Metric", style: "Header" },
      { value: "Value", style: "Header" },
    ]);
    payload.kpis.forEach((k) => {
      addRow([
        { value: k.label, style: "Cell" },
        { value: k.value, style: "CellBold" },
      ]);
    });
    addRow([{ value: "" }]);
  }

  payload.sections.forEach((sec, idx) => {
    if (idx > 0) addRow([{ value: "" }]);
    if (sec.heading) {
      addRow([{ value: sec.heading, style: "SectionHeading" }]);
    }
    if (sec.headers.length > 0) {
      addRow(sec.headers.map((h) => ({ value: h, style: "Header" })));
    }
    sec.rows.forEach((row) => {
      addRow(
        row.map((val) => ({
          value: val,
          style: isNumericDisplay(val) ? "CellRight" : "Cell",
          numeric: true,
        }))
      );
    });
  });

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="Title">
   <Font ss:FontName="Calibri" ss:Size="14" ss:Bold="1" ss:Color="#4C1D95"/>
  </Style>
  <Style ss:ID="Meta">
   <Font ss:FontName="Calibri" ss:Size="9" ss:Color="#475569"/>
  </Style>
  <Style ss:ID="SectionHeading">
   <Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1" ss:Color="#1E293B"/>
  </Style>
  <Style ss:ID="Header">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#6D28D9" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Cell">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="CellBold">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="CellRight">
   <Font ss:FontName="Calibri" ss:Size="10" ss:Color="#0F172A"/>
   <Alignment ss:Horizontal="Right"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="${escapeXml(sheetName)}">
  <Table>
   ${rowsXml.join("\n   ")}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob(["\uFEFF" + workbookXml], {
    type: "application/vnd.ms-excel;charset=utf-8;",
  });
  triggerDownload(blob, `${payload.slug}-${today}.xls`);
  return true;
}

/**
 * Renders a clean, branded, print-optimized document inside a hidden iframe
 * respecting all tenant Print & PDF Layout preferences (paper size, orientation,
 * margins, density, branding/logo, GSTIN, active filters, repeating headers,
 * signatory block, and custom footer note) and triggers the browser print / Save as PDF dialog.
 */
export function printFormattedReport(payload: ReportExportPayload): boolean {
  const prefs: ReportPrintPreferences = {
    ...DEFAULT_REPORT_PREFERENCES,
    ...(payload.prefs ?? {}),
  };

  const maxCols = payload.sections.reduce(
    (max, sec) => Math.max(max, sec.headers.length, sec.rows[0]?.length ?? 0),
    0
  );

  const orientation =
    prefs.print_orientation === "auto"
      ? maxCols >= 7
        ? "landscape"
        : "portrait"
      : prefs.print_orientation;

  const marginMm =
    prefs.print_margins === "compact"
      ? "8mm"
      : prefs.print_margins === "wide"
        ? "18mm"
        : "12mm";

  const cellPad = prefs.print_density === "compact" ? "5px 7px" : "8px 10px";
  const fontSize = prefs.print_density === "compact" ? "10.5px" : "11.5px";
  const today = todayDateIST();
  const docTitle = `${payload.slug}-${today}`;

  const kpiHtml =
    payload.kpis && payload.kpis.length > 0
      ? `<div class="kpi-grid">
          ${payload.kpis
            .map(
              (k) => `<div class="kpi-card">
                <div class="kpi-label">${escapeHtml(k.label)}</div>
                <div class="kpi-value">${escapeHtml(k.value)}</div>
              </div>`
            )
            .join("")}
        </div>`
      : "";

  const sectionsHtml =
    payload.sections.length > 0
      ? payload.sections
          .map((sec) => {
            const theadHtml =
              sec.headers.length > 0
                ? `<thead><tr>${sec.headers
                    .map((h) => `<th>${escapeHtml(h)}</th>`)
                    .join("")}</tr></thead>`
                : "";
            const tbodyHtml =
              sec.rows.length > 0
                ? `<tbody>${sec.rows
                    .map(
                      (row) =>
                        `<tr>${row
                          .map((cell) => {
                            const cls = isNumericDisplay(cell) ? ' class="num"' : "";
                            return `<td${cls}>${escapeHtml(cell)}</td>`;
                          })
                          .join("")}</tr>`
                    )
                    .join("")}</tbody>`
                : `<tbody><tr><td colspan="${Math.max(sec.headers.length, 1)}" class="empty">No rows for the selected filters.</td></tr></tbody>`;
            return `<section class="report-section">
              ${sec.heading ? `<h2 class="section-title">${escapeHtml(sec.heading)}</h2>` : ""}
              <table>${theadHtml}${tbodyHtml}</table>
            </section>`;
          })
          .join("")
      : `<div class="empty-box">No tabular data is visible on this view for the selected period.</div>`;

  const filterChipsHtml =
    prefs.print_show_filters &&
    ((payload.dateRangeLabel && payload.dateRangeLabel.length > 0) ||
      (payload.filterSummary && payload.filterSummary.length > 0))
      ? `<div class="filter-bar">
          ${payload.dateRangeLabel ? `<span class="chip"><strong>Period:</strong> ${escapeHtml(payload.dateRangeLabel)}</span>` : ""}
          ${(payload.filterSummary ?? [])
            .map((f) => `<span class="chip">${escapeHtml(f)}</span>`)
            .join("")}
        </div>`
      : "";

  const signatoryHtml = prefs.print_show_signatory
    ? `<div class="signatory-grid">
        <div class="sig-box"><div class="sig-line"></div><div class="sig-label">Prepared By</div></div>
        <div class="sig-box"><div class="sig-line"></div><div class="sig-label">Verified By</div></div>
        <div class="sig-box"><div class="sig-line"></div><div class="sig-label">Authorized Signatory</div></div>
      </div>`
    : "";

  const logoHtml =
    prefs.print_show_logo && payload.logoUrl
      ? `<img src="${escapeHtml(payload.logoUrl)}" alt="Logo" class="brand-logo" />`
      : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    @page {
      size: ${prefs.print_paper_size} ${orientation};
      margin: ${marginMm};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: ${fontSize};
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 12px;
      border-bottom: 2px solid #6d28d9;
      margin-bottom: 14px;
    }
    .brand-left {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-logo {
      max-height: 40px;
      max-width: 110px;
      object-fit: contain;
    }
    .report-title {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      color: #14122b;
      letter-spacing: -0.01em;
    }
    .report-sub {
      margin: 2px 0 0;
      font-size: 11px;
      color: #475569;
    }
    .header-right {
      text-align: right;
      font-size: 10.5px;
      color: #475569;
    }
    .tenant-name {
      font-size: 12.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .filter-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 14px;
    }
    .chip {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 6px;
      background: #f5f3ff;
      border: 1px solid #ddd6fe;
      color: #4c1d95;
      font-size: 10px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      margin-bottom: 16px;
    }
    .kpi-card {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 8px 10px;
      background: #f8fafc;
      break-inside: avoid;
    }
    .kpi-label {
      font-size: 9.5px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #64748b;
    }
    .kpi-value {
      margin-top: 3px;
      font-size: 14px;
      font-weight: 700;
      color: #0f172a;
      font-variant-numeric: tabular-nums;
    }
    .report-section {
      margin-bottom: 16px;
    }
    .section-title {
      margin: 0 0 6px;
      font-size: 12.5px;
      font-weight: 700;
      color: #1e293b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #e2e8f0;
    }
    thead {
      display: ${prefs.print_repeat_headers ? "table-header-group" : "table-row-group"};
    }
    th {
      background: #f5f3ff;
      color: #4c1d95;
      font-weight: 700;
      text-align: left;
      padding: ${cellPad};
      border-bottom: 1.5px solid #c4b5fd;
      border-right: 1px solid #e2e8f0;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    td {
      padding: ${cellPad};
      border-bottom: 1px solid #e2e8f0;
      border-right: 1px solid #f1f5f9;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr:nth-child(even) {
      background: #fafafa;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    td.num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    td.empty, .empty-box {
      text-align: center;
      color: #64748b;
      padding: 18px;
      border: 1px dashed #cbd5e1;
      border-radius: 8px;
    }
    .signatory-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 28px;
      margin-top: 34px;
      break-inside: avoid;
    }
    .sig-box {
      text-align: center;
    }
    .sig-line {
      border-bottom: 1px solid #475569;
      height: 28px;
      margin-bottom: 6px;
    }
    .sig-label {
      font-size: 10px;
      font-weight: 600;
      color: #475569;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .footer {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 9.5px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand-left">
      ${logoHtml}
      <div>
        <h1 class="report-title">${escapeHtml(payload.title)}</h1>
        ${payload.subtitle ? `<p class="report-sub">${escapeHtml(payload.subtitle)}</p>` : ""}
      </div>
    </div>
    <div class="header-right">
      ${payload.tenantName ? `<div class="tenant-name">${escapeHtml(payload.tenantName)}</div>` : ""}
      ${payload.storeName ? `<div>Branch: ${escapeHtml(payload.storeName)}</div>` : ""}
      ${prefs.print_show_gstin && payload.gstin ? `<div>GSTIN: <strong>${escapeHtml(payload.gstin)}</strong></div>` : ""}
      <div>Generated: ${escapeHtml(formatDateTimeIST(new Date(), { showTzSuffix: true }))}</div>
    </div>
  </div>
  ${filterChipsHtml}
  ${kpiHtml}
  ${sectionsHtml}
  ${signatoryHtml}
  <div class="footer">
    <span>${escapeHtml(prefs.print_footer_note || "")}</span>
    <span>${escapeHtml(prefs.print_paper_size)} • ${escapeHtml(orientation.toUpperCase())}</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!win || !doc) {
    document.body.removeChild(iframe);
    return false;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1000);
  };

  win.onafterprint = cleanup;
  window.setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch {
      window.print();
    }
    window.setTimeout(cleanup, 15000);
  }, 250);

  return true;
}

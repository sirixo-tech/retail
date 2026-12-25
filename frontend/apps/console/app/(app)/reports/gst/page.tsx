"use client";

import { formatInr } from "@selfx/types";
import { Button, DatePicker, HeaderKpiChips, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FileArchive,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  Loader2,
  Receipt,
  RefreshCw,
  Scale,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type GstTab = "gstr1" | "gstr3b" | "audit_pack" | "tally_xml";

interface Gstr1Preview {
  month: string;
  gstin: string;
  b2b_count: number;
  b2b_total: number;
  b2c_total: number;
  b2c_tax: number;
  hsn_count: number;
  total_turnover: number;
  details?: {
    gstin?: string;
    fp?: string;
    b2b?: Array<{
      ctin: string;
      inv: Array<{ inum: string; idt: string; val: number; pos: string }>;
    }>;
    b2cl?: Array<{
      pos: string;
      inum: string;
      idt: string;
      val: number;
    }>;
    b2cs?: Array<{
      sply_ty: string;
      pos: string;
      rt: number;
      txval: number;
      camt: number;
      samt: number;
      iamt: number;
      csamt?: number;
    }>;
    cdnr?: Array<Record<string, unknown>>;
    cdnur?: Array<Record<string, unknown>>;
    hsn?: {
      data?: Array<{
        num: number;
        hsn_sc: string;
        desc?: string;
        uqc?: string;
        qty: number;
        txval: number;
        iamt: number;
        camt: number;
        samt: number;
        csamt?: number;
      }>;
    };
  };
}

interface Gstr3bLine {
  label: string;
  taxable_paise: number;
  igst_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  cess_paise: number;
  grn_count?: number;
  total_paise?: number;
}

interface Gstr3bData {
  gstin: string;
  month: string;
  ret_period: string;
  outward_supplies: Record<string, Gstr3bLine>;
  eligible_itc: {
    "4_a": Gstr3bLine;
  };
  net_tax_payable: {
    output_tax_paise: number;
    eligible_itc_paise: number;
    igst_paise: number;
    cgst_paise: number;
    sgst_paise: number;
    cess_paise: number;
    total_payable_paise: number;
    itc_carry_forward_paise: number;
  };
}

interface StoreOpt {
  id: string;
  name: string;
}

function currentMonthIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(month: string): { from: string; to: string } {
  const [yStr, mStr] = month.split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${y}-${String(m).padStart(2, "0")}-01`,
    to: `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  };
}

function formatRupees(val: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(val || 0);
}

export default function GstAndTallyHubPage() {
  const [activeTab, setActiveTab] = useState<GstTab>("gstr1");
  const [month, setMonth] = useState<string>(() => currentMonthIso());
  const [fromDate, setFromDate] = useState<string>(() => monthRange(currentMonthIso()).from);
  const [toDate, setToDate] = useState<string>(() => monthRange(currentMonthIso()).to);
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [storeId, setStoreId] = useState<string>("");

  const [gstr1, setGstr1] = useState<Gstr1Preview | null>(null);
  const [gstr3b, setGstr3b] = useState<Gstr3bData | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState<string | null>(null);

  // Tally Prime XML include options
  const [tallyTypes, setTallyTypes] = useState<string[]>([
    "sales",
    "purchases",
    "credit_notes",
    "receipts",
  ]);

  useEffect(() => {
    fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        const list: StoreOpt[] = Array.isArray(b?.data?.stores)
          ? b.data.stores
          : Array.isArray(b?.data)
            ? b.data
            : [];
        setStores(list);
      })
      .catch(() => {});
  }, []);

  const loadReports = useCallback(async (targetMonth: string) => {
    if (!/^\d{4}-\d{2}$/.test(targetMonth)) return;
    setLoading(true);
    try {
      const [r1, r3b] = await Promise.all([
        fetch(`/api/v1/reports/gstr1/${encodeURIComponent(targetMonth)}/preview`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch(`/api/v1/reports/gstr3b/${encodeURIComponent(targetMonth)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);
      if (r1?.ok) {
        const j1 = (await r1.json().catch(() => null)) as { data?: Gstr1Preview } | null;
        setGstr1(j1?.data ?? null);
      } else {
        setGstr1(null);
      }
      if (r3b?.ok) {
        const j3 = (await r3b.json().catch(() => null)) as { data?: Gstr3bData } | null;
        setGstr3b(j3?.data ?? null);
      } else {
        setGstr3b(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports(month);
    const rng = monthRange(month);
    setFromDate(rng.from);
    setToDate(rng.to);
  }, [month, loadReports]);

  async function downloadEndpoint(key: string, url: string, fallbackName: string) {
    setDownloading(key);
    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        notify.error(err?.error?.message || `Download failed (HTTP ${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") ?? "";
      const m = /filename="?([^";]+)"?/i.exec(disp);
      const filename = m?.[1] || fallbackName;
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(objUrl);
      notify.success(`Downloaded ${filename}.`);
    } catch {
      notify.error("Network error while exporting file.");
    } finally {
      setDownloading(null);
    }
  }

  const b2bFlatInvoices = useMemo(() => {
    const out: Array<{ ctin: string; inum: string; idt: string; val: number; pos: string }> = [];
    for (const grp of gstr1?.details?.b2b ?? []) {
      for (const inv of grp.inv ?? []) {
        out.push({ ctin: grp.ctin, ...inv });
      }
    }
    return out;
  }, [gstr1]);

  const b2clRows = gstr1?.details?.b2cl ?? [];
  const b2csRows = gstr1?.details?.b2cs ?? [];
  const hsnRows = gstr1?.details?.hsn?.data ?? [];

  const b2clTotalVal = useMemo(
    () => b2clRows.reduce((s, r) => s + Number(r.val || 0), 0),
    [b2clRows],
  );
  const b2csTotalVal = useMemo(
    () =>
      b2csRows.reduce(
        (s, r) => s + Number(r.txval || 0) + Number(r.camt || 0) + Number(r.samt || 0) + Number(r.iamt || 0),
        0,
      ),
    [b2csRows],
  );

  const tallyQueryUrl = useMemo(() => {
    const qs = new URLSearchParams();
    if (fromDate) qs.set("from", fromDate);
    if (toDate) qs.set("to", toDate);
    if (storeId) qs.set("store_id", storeId);
    if (tallyTypes.length > 0) qs.set("include", tallyTypes.join(","));
    return `/api/v1/reports/tally-xml?${qs.toString()}`;
  }, [fromDate, toDate, storeId, tallyTypes]);

  const auditPackUrl = useMemo(() => {
    const qs = new URLSearchParams();
    if (fromDate) qs.set("from", fromDate);
    if (toDate) qs.set("to", toDate);
    return `/api/v1/reports/gst-audit-pack?${qs.toString()}`;
  }, [fromDate, toDate]);

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        icon={<ShieldCheck className="h-5 w-5" />}
        title="GST Compliance & Tally Prime XML Hub"
        description="File-ready GSTR-1 Outward JSON, GSTR-3B Monthly Tax & Purchase ITC Summary, CA Audit ZIP Pack, and 1-click Tally Prime Vouchers XML."
        chips={[
          { label: gstr1?.gstin || gstr3b?.gstin ? `GSTIN: ${gstr1?.gstin || gstr3b?.gstin}` : "GSTIN: Configure in Settings", tone: gstr1?.gstin ? "ok" : "warn" },
          { label: `Filing Period: ${month}`, tone: "neutral" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink">
              <Calendar size={13} className="text-ink-2" />
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                aria-label="GST Filing Month"
                className="bg-transparent text-xs font-semibold text-ink outline-none"
              />
            </label>
            <Button variant="secondary" size="sm" onClick={() => void loadReports(month)}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </Button>
            <Link
              href="/reports/settings"
              className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              Report Settings
            </Link>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "Total Turnover", value: formatRupees(gstr1?.total_turnover ?? 0), icon: <Receipt size={13} /> },
          { label: "B2B Registered", value: `${gstr1?.b2b_count ?? 0} inv · ${formatRupees(gstr1?.b2b_total ?? 0)}`, tone: "info", icon: <Building2 size={13} /> },
          { label: "Output Tax (3B)", value: formatInr(gstr3b?.net_tax_payable.output_tax_paise ?? 0), icon: <Scale size={13} /> },
          { label: "Eligible Purchase ITC", value: formatInr(gstr3b?.net_tax_payable.eligible_itc_paise ?? 0), tone: "ok", icon: <CheckCircle2 size={13} /> },
          {
            label: "Net GST Payable",
            value: formatInr(gstr3b?.net_tax_payable.total_payable_paise ?? 0),
            tone: (gstr3b?.net_tax_payable.total_payable_paise ?? 0) > 0 ? "warn" : "ok",
            icon: <ShieldCheck size={13} />,
          },
        ]}
      />

      {/* 4 Compliance Hub Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-line bg-surface p-1 shadow-2xs">
        {(
          [
            { id: "gstr1", label: "GSTR-1 Outward", Icon: FileJson },
            { id: "gstr3b", label: "GSTR-3B Summary", Icon: Scale },
            { id: "audit_pack", label: "GST Audit Pack (B2B/B2CL/B2CS)", Icon: FileArchive },
            { id: "tally_xml", label: "Tally Prime XML Export", Icon: FileCode2 },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === id ? "bg-accent text-accent-ink shadow-2xs" : "text-ink-2 hover:text-ink"
            }`}
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-line bg-surface py-16 text-xs text-ink-2">
          <Loader2 size={16} className="mr-2 animate-spin text-accent" />
          Compiling GST returns for {month}...
        </div>
      ) : null}

      {/* TAB 1: GSTR-1 OUTWARD */}
      {!loading && activeTab === "gstr1" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                GSTR-1 Outward Supplies ({month})
              </h2>
              <p className="mt-0.5 text-xs text-ink-2">
                GST Portal Offline Tool JSON including B2B, B2CL (&gt;₹2.5L inter-state), B2CS rate-wise summary, CDNR/CDNUR credit notes, and HSN-wise totals.
              </p>
            </div>
            <Button
              disabled={downloading === "gstr1"}
              onClick={() =>
                void downloadEndpoint(
                  "gstr1",
                  `/api/v1/reports/gstr1/${encodeURIComponent(month)}`,
                  `gstr1_${month}.json`,
                )
              }
            >
              {downloading === "gstr1" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              Download GSTR-1 JSON
            </Button>
          </div>

          {/* B2B Invoices */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">
                Table 4A — B2B Registered Invoices ({b2bFlatInvoices.length})
              </h3>
              <span className="num text-xs font-semibold text-ink">
                {formatRupees(gstr1?.b2b_total ?? 0)}
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase text-ink-2">
                  <tr>
                    <th className="px-3.5 py-2.5">Buyer GSTIN</th>
                    <th className="px-3.5 py-2.5">Invoice #</th>
                    <th className="px-3.5 py-2.5">Date</th>
                    <th className="px-3.5 py-2.5">POS</th>
                    <th className="px-3.5 py-2.5 text-right">Invoice Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {b2bFlatInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-ink-3">
                        No B2B registered GSTIN invoices in {month}.
                      </td>
                    </tr>
                  ) : (
                    b2bFlatInvoices.map((inv, idx) => (
                      <tr key={`${inv.inum}-${idx}`} className="hover:bg-bg/40">
                        <td className="px-3.5 py-2.5 font-mono font-semibold text-ink">{inv.ctin}</td>
                        <td className="px-3.5 py-2.5 font-mono text-accent">{inv.inum}</td>
                        <td className="px-3.5 py-2.5 text-ink-2">{inv.idt}</td>
                        <td className="px-3.5 py-2.5 font-mono text-ink-2">{inv.pos}</td>
                        <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">
                          {formatRupees(inv.val)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* B2CS Rate-wise Summary */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">
                Table 7 — B2CS Consumer Summary ({b2csRows.length} rate buckets)
              </h3>
              <span className="num text-xs font-semibold text-ink">
                {formatRupees(b2csTotalVal)}
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase text-ink-2">
                  <tr>
                    <th className="px-3.5 py-2.5">Supply Type</th>
                    <th className="px-3.5 py-2.5">POS</th>
                    <th className="px-3.5 py-2.5 text-right">GST %</th>
                    <th className="px-3.5 py-2.5 text-right">Taxable Value</th>
                    <th className="px-3.5 py-2.5 text-right">CGST</th>
                    <th className="px-3.5 py-2.5 text-right">SGST</th>
                    <th className="px-3.5 py-2.5 text-right">IGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {b2csRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-ink-3">
                        No B2CS outward supplies recorded for {month}.
                      </td>
                    </tr>
                  ) : (
                    b2csRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-bg/40">
                        <td className="px-3.5 py-2.5 font-semibold text-ink">{row.sply_ty}</td>
                        <td className="px-3.5 py-2.5 font-mono text-ink-2">{row.pos || "—"}</td>
                        <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">{row.rt}%</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink">{formatRupees(row.txval)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(row.camt)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(row.samt)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(row.iamt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* HSN Summary */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              Table 12 — HSN-Wise Outward Summary ({hsnRows.length})
            </h3>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase text-ink-2">
                  <tr>
                    <th className="px-3.5 py-2.5">HSN Code</th>
                    <th className="px-3.5 py-2.5 text-right">Qty</th>
                    <th className="px-3.5 py-2.5 text-right">Taxable Value</th>
                    <th className="px-3.5 py-2.5 text-right">CGST</th>
                    <th className="px-3.5 py-2.5 text-right">SGST</th>
                    <th className="px-3.5 py-2.5 text-right">IGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {hsnRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-ink-3">
                        No HSN entries for {month}.
                      </td>
                    </tr>
                  ) : (
                    hsnRows.map((h) => (
                      <tr key={h.num} className="hover:bg-bg/40">
                        <td className="px-3.5 py-2.5 font-mono font-semibold text-ink">{h.hsn_sc || "UNASSIGNED"}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{h.qty}</td>
                        <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">{formatRupees(h.txval)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(h.camt)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(h.samt)}</td>
                        <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatRupees(h.iamt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 2: GSTR-3B SUMMARY */}
      {!loading && activeTab === "gstr3b" ? (
        <div className="space-y-5">
          {!gstr3b ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-ink-2">
              GSTR-3B summary unavailable for {month}.
            </div>
          ) : (
            <>
              {/* Table 3.1 Outward Supplies */}
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      Table 3.1 — Outward Supplies &amp; Output Tax Liability (Net of Credit Notes)
                    </h2>
                    <p className="text-xs text-ink-2">
                      Return Period {gstr3b.ret_period} · GSTIN {gstr3b.gstin || "Not configured"}
                    </p>
                  </div>
                  <StatusBadge status="active" label={`Period ${gstr3b.month}`} />
                </div>

                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase text-ink-2">
                      <tr>
                        <th className="px-3.5 py-2.5">Nature of Supplies</th>
                        <th className="px-3.5 py-2.5 text-right">Taxable Value</th>
                        <th className="px-3.5 py-2.5 text-right">IGST</th>
                        <th className="px-3.5 py-2.5 text-right">CGST</th>
                        <th className="px-3.5 py-2.5 text-right">SGST</th>
                        <th className="px-3.5 py-2.5 text-right">Cess</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {Object.entries(gstr3b.outward_supplies).map(([key, row]) => (
                        <tr key={key} className="hover:bg-bg/40">
                          <td className="px-3.5 py-2.5">
                            <span className="mr-1.5 font-mono text-[11px] font-semibold text-accent">
                              ({key.replace(/_/g, ".")})
                            </span>
                            <span className="text-ink">{row.label}</span>
                          </td>
                          <td className="num px-3.5 py-2.5 text-right font-semibold text-ink">
                            {formatInr(row.taxable_paise)}
                          </td>
                          <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatInr(row.igst_paise)}</td>
                          <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatInr(row.cgst_paise)}</td>
                          <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatInr(row.sgst_paise)}</td>
                          <td className="num px-3.5 py-2.5 text-right text-ink-2">{formatInr(row.cess_paise)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Table 4A Purchase ITC */}
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">
                    Table 4(A) — Eligible Input Tax Credit (ITC from Verified Purchase GRNs)
                  </h2>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {gstr3b.eligible_itc["4_a"].grn_count ?? 0} GRNs counted
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-5">
                  {[
                    { label: "Taxable Purchases", val: gstr3b.eligible_itc["4_a"].taxable_paise },
                    { label: "ITC IGST", val: gstr3b.eligible_itc["4_a"].igst_paise },
                    { label: "ITC CGST", val: gstr3b.eligible_itc["4_a"].cgst_paise },
                    { label: "ITC SGST", val: gstr3b.eligible_itc["4_a"].sgst_paise },
                    { label: "Total Eligible ITC", val: gstr3b.eligible_itc["4_a"].total_paise ?? 0, strong: true },
                  ].map((c) => (
                    <div
                      key={c.label}
                      className={`rounded-xl border p-3.5 ${
                        c.strong
                          ? "border-emerald-300 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/30"
                          : "border-line bg-bg/50"
                      }`}
                    >
                      <p className="text-[11px] font-semibold uppercase text-ink-2">{c.label}</p>
                      <p className="num mt-1 text-base font-bold text-ink">{formatInr(c.val)}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Table 6.1 Net Tax Payable */}
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
                <h2 className="text-sm font-semibold text-ink">
                  Table 6.1 — Net GST Payable (Output Tax − Eligible ITC)
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7">
                  {[
                    { label: "Output Tax", val: gstr3b.net_tax_payable.output_tax_paise },
                    { label: "Eligible ITC", val: gstr3b.net_tax_payable.eligible_itc_paise },
                    { label: "Net IGST", val: gstr3b.net_tax_payable.igst_paise },
                    { label: "Net CGST", val: gstr3b.net_tax_payable.cgst_paise },
                    { label: "Net SGST", val: gstr3b.net_tax_payable.sgst_paise },
                    { label: "Net Cess", val: gstr3b.net_tax_payable.cess_paise ?? 0 },
                    { label: "Net Cash Payable", val: gstr3b.net_tax_payable.total_payable_paise, highlight: true },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className={`rounded-xl border p-3.5 ${
                        item.highlight
                          ? "border-accent bg-accent-soft/50"
                          : "border-line bg-bg/50"
                      }`}
                    >
                      <p className="text-[10.5px] font-semibold uppercase text-ink-2">{item.label}</p>
                      <p className="num mt-1 text-sm font-bold text-ink">{formatInr(item.val)}</p>
                    </div>
                  ))}
                </div>
                {gstr3b.net_tax_payable.itc_carry_forward_paise > 0 ? (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    Excess ITC Carry-Forward to next month:{" "}
                    <strong className="num">
                      {formatInr(gstr3b.net_tax_payable.itc_carry_forward_paise)}
                    </strong>
                  </p>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* TAB 3: GST AUDIT PACK (True B2B / B2CL / B2CS Breakdown + ZIP Download) */}
      {!loading && activeTab === "audit_pack" ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">
                  CA GST Audit Pack (.zip) — True B2B / B2CL / B2CS Breakdown
                </h2>
                <p className="mt-1 text-xs text-ink-2">
                  Downloads a complete accountant-ready ZIP archive containing itemized GSTR-1 sales CSV (strictly partitioned into B2B Registered, B2CL Interstate &gt;₹2.5L, and B2CS Consumer without double-counting), HSN summary CSV, and Purchase ITC register.
                </p>
              </div>
              <Button
                disabled={downloading === "audit_pack"}
                onClick={() =>
                  void downloadEndpoint(
                    "audit_pack",
                    auditPackUrl,
                    `gst_audit_pack_${fromDate}_to_${toDate}.zip`,
                  )
                }
              >
                {downloading === "audit_pack" ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FileArchive size={14} />
                )}
                Download GST Audit Pack (.zip)
              </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 max-w-md">
              <div className="text-xs font-semibold text-ink">
                <span className="mb-1 block">Audit Period From</span>
                <DatePicker value={fromDate} onChange={setFromDate} placeholder="From date" />
              </div>
              <div className="text-xs font-semibold text-ink">
                <span className="mb-1 block">Audit Period To</span>
                <DatePicker value={toDate} onChange={setToDate} placeholder="To date" />
              </div>
            </div>

            {/* Live B2B / B2CL / B2CS Breakdown Cards */}
            <div className="grid gap-4 sm:grid-cols-3 pt-2">
              <div className="rounded-xl border border-blue-200 bg-blue-50/45 p-4 dark:border-blue-800/70 dark:bg-blue-950/30">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  B2B (Registered GSTIN)
                </p>
                <p className="num mt-1.5 text-xl font-bold text-ink">
                  {formatRupees(gstr1?.b2b_total ?? 0)}
                </p>
                <p className="mt-1 text-xs text-ink-2">
                  {b2bFlatInvoices.length} invoice{b2bFlatInvoices.length === 1 ? "" : "s"} across{" "}
                  {(gstr1?.details?.b2b ?? []).length} GSTIN buyer(s)
                </p>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/45 p-4 dark:border-amber-800/70 dark:bg-amber-950/30">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  B2CL (Inter-state &gt; ₹2.5L)
                </p>
                <p className="num mt-1.5 text-xl font-bold text-ink">
                  {formatRupees(b2clTotalVal)}
                </p>
                <p className="mt-1 text-xs text-ink-2">
                  {b2clRows.length} large unregistered inter-state invoice{b2clRows.length === 1 ? "" : "s"}
                </p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/45 p-4 dark:border-emerald-800/70 dark:bg-emerald-950/30">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  B2CS (Consumer Retail)
                </p>
                <p className="num mt-1.5 text-xl font-bold text-ink">
                  {formatRupees(b2csTotalVal)}
                </p>
                <p className="mt-1 text-xs text-ink-2">
                  {b2csRows.length} state × GST-slab summary bucket(s) (excludes B2CL)
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB 4: TALLY PRIME XML EXPORT */}
      {!loading && activeTab === "tally_xml" ? (
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">
                Tally Prime Vouchers XML Export
              </h2>
              <p className="mt-1 text-xs text-ink-2">
                Generates import-ready Tally Prime XML (`ENVELOPE` → `IMPORTDATA` → `VOUCHER`) with GST CGST/SGST/IGST ledgers, party accounts, and round-off lines. Import directly via Tally Prime → Gateway of Tally → Import → Vouchers.
              </p>
            </div>
            <Button
              disabled={downloading === "tally_xml" || tallyTypes.length === 0}
              onClick={() =>
                void downloadEndpoint(
                  "tally_xml",
                  tallyQueryUrl,
                  `tally-prime-${fromDate}-to-${toDate}.xml`,
                )
              }
            >
              {downloading === "tally_xml" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <FileSpreadsheet size={14} />
              )}
              Download Tally Prime XML
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 block">From Date</span>
              <DatePicker value={fromDate} onChange={setFromDate} placeholder="From date" />
            </div>
            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 block">To Date</span>
              <DatePicker value={toDate} onChange={setToDate} placeholder="To date" />
            </div>
            <label className="block text-xs font-semibold text-ink">
              Store Scope
              <select
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent"
              >
                <option value="">All Stores (Consolidated)</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-ink">Voucher Types to Include</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: "sales", label: "Sales Vouchers (POS & Online)" },
                  { id: "purchases", label: "Purchase Vouchers (Verified GRNs)" },
                  { id: "credit_notes", label: "Credit Notes (Sales Returns)" },
                  { id: "receipts", label: "Payment / Receipt Vouchers" },
                ] as const
              ).map((v) => {
                const checked = tallyTypes.includes(v.id);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() =>
                      setTallyTypes((prev) =>
                        prev.includes(v.id)
                          ? prev.filter((x) => x !== v.id)
                          : [...prev, v.id],
                      )
                    }
                    className={`cursor-pointer rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                      checked
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-bg text-ink-2 hover:text-ink"
                    }`}
                  >
                    {checked ? "✓ " : ""}
                    {v.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

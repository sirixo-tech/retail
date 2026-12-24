"use client";

import {
  ArrowLeft,
  CheckCircle2,
  PackageCheck,
} from "lucide-react";
import { notify } from "@selfx/ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  buildGrnSubmitPayload,
  deriveGrnJourneyStep,
  getGrnHeaderStatus,
  type GrnLineDraft,
  type GrnPurchaseMeta,
} from "@/components/procurement/grn-helpers";
import { GrnJourneyBar } from "@/components/procurement/grn-journey-bar";
import { GrnLineCard } from "@/components/procurement/grn-line-card";
import { GrnReceiptSummary } from "@/components/procurement/grn-receipt-summary";
import { GrnSummaryTiles } from "@/components/procurement/grn-summary-tiles";
import { PoStatusPill } from "@/components/procurement/po-status-pill";

const inrCompact = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: (paise || 0) % 100 === 0 ? 0 : 2,
  }).format((paise || 0) / 100);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function GrnLoadingSkeleton() {
  return (
    <div className="mx-auto max-w-[1360px] space-y-5 pb-12 animate-pulse" aria-busy="true" aria-label="Loading GRN inspection">
      <div className="h-4 w-56 rounded bg-surface-muted dark:bg-slate-800" />
      <div className="h-28 w-full rounded-[20px] bg-surface-muted dark:bg-slate-800" />
      <div className="h-14 w-full rounded-[20px] bg-surface-muted dark:bg-slate-800" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 rounded-[20px] bg-surface-muted dark:bg-slate-800" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <div className="h-64 rounded-[20px] bg-surface-muted dark:bg-slate-800" />
          <div className="h-36 rounded-[20px] bg-surface-muted dark:bg-slate-800" />
        </div>
        <div className="space-y-4">
          <div className="h-80 rounded-[20px] bg-surface-muted dark:bg-slate-800" />
          <div className="h-32 rounded-[20px] bg-surface-muted dark:bg-slate-800" />
        </div>
      </div>
    </div>
  );
}

export default function ReviewGrnReceivePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id ?? "";

  const [po, setPo] = useState<GrnPurchaseMeta | null>(null);
  const [lines, setLines] = useState<GrnLineDraft[]>([]);
  const [remainingByLine, setRemainingByLine] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [challanNote, setChallanNote] = useState("");
  const clientUuidRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );

  useEffect(() => {
    clientUuidRef.current =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }, [id]);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/purchases/${id}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const j = await res.json();
        const purchase = j?.data?.purchase;
        const rawLines = j?.data?.lines ?? [];
        setPo(purchase ?? null);

        // Enrich shelf_life_value/unit from store catalog so Date of Mfg auto-calculates Expiry
        const shelfLifeByItem = new Map<string, { value: number | null; unit: string | null }>();
        if (purchase?.store_id) {
          try {
            const itemsRes = await fetch(`/api/v1/stores/${purchase.store_id}/items`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            if (itemsRes.ok) {
              const itemsJson = (await itemsRes.json().catch(() => null)) as {
                data?: Array<{
                  id: string;
                  shelf_life_value?: number | null;
                  shelf_life_unit?: string | null;
                }>;
              } | null;
              for (const it of itemsJson?.data ?? []) {
                if (it.shelf_life_value) {
                  shelfLifeByItem.set(it.id, {
                    value: it.shelf_life_value,
                    unit: it.shelf_life_unit ?? "days",
                  });
                }
              }
            }
          } catch {
            // optional enrichment
          }
        }

        const remMap: Record<string, number> = {};
        setLines(
          rawLines.map(
            (l: {
              id: string;
              store_item_id: string;
              name: string;
              sku?: string;
              qty: number;
              received_qty?: number;
              remaining_qty?: number;
              cost_paise: number;
              batch_number?: string | null;
              manufacturing_date?: string | null;
              expires_on?: string | null;
              shelf_life_value?: number | null;
              shelf_life_unit?: string | null;
            }) => {
              const ordered = Number(l.qty || 0);
              const alreadyRec = Number(l.received_qty || 0);
              const remaining =
                l.remaining_qty != null
                  ? Math.max(0, Number(l.remaining_qty))
                  : Math.max(0, ordered - alreadyRec);
              remMap[l.id] = remaining;
              const sl = shelfLifeByItem.get(l.store_item_id);
              return {
                id: l.id,
                store_item_id: l.store_item_id,
                name: l.name,
                sku: l.sku,
                ordered_qty: ordered,
                cost_paise: Number(l.cost_paise || 0),
                received_qty: remaining,
                exception: "",
                exception_qty: 0,
                batch_number: l.batch_number || "",
                manufacturing_date: l.manufacturing_date || "",
                expires_on: l.expires_on || "",
                shelf_life_value: l.shelf_life_value ?? sl?.value ?? null,
                shelf_life_unit: l.shelf_life_unit ?? sl?.unit ?? null,
                notes: "",
              };
            },
          ),
        );
        setRemainingByLine(remMap);
      }
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  function updateLine(idx: number, patch: Partial<GrnLineDraft>) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function fillAllOrdered() {
    setLines((prev) =>
      prev.map((l) => ({
        ...l,
        received_qty: remainingByLine[l.id] ?? l.ordered_qty,
        exception: "",
        exception_qty: 0,
      })),
    );
  }

  const isGrnClosed = Boolean(
    po && ["fully_received", "received", "closed", "cancelled"].includes(String(po.status ?? "").toLowerCase()),
  );

  const summary = useMemo(() => {
    const orderedUnits = lines.reduce((s, l) => s + l.ordered_qty, 0);
    const goodUnits = lines.reduce((s, l) => s + l.received_qty, 0);
    const exceptionUnits = lines.reduce((s, l) => s + (l.exception ? l.exception_qty : 0), 0);
    const goodValuePaise = lines.reduce((s, l) => s + Math.round(l.received_qty * l.cost_paise), 0);
    const inspectedCount = lines.filter((l) => l.received_qty > 0 || Boolean(l.exception)).length;
    return { orderedUnits, goodUnits, exceptionUnits, goodValuePaise, inspectedCount };
  }, [lines]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!po || isGrnClosed || submitting) return;
    setSubmitting(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const payload = buildGrnSubmitPayload(lines, challanNote, clientUuidRef.current);
      const res = await fetch(`/api/v1/purchases/${po.id}/goods-receipts`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Failed to post Goods Receipt Note.");
        setSubmitting(false);
        return;
      }
      notify.success("Goods Receipt Note posted and stock added.");
      router.push(`/purchases/${po.id}`);
      router.refresh();
    } catch {
      notify.error("Network error while posting GRN.");
      setSubmitting(false);
    }
  }

  if (loading) {
    return <GrnLoadingSkeleton />;
  }

  if (!po) {
    return (
      <div className="mx-auto max-w-[1360px] space-y-4 py-6">
        <Link
          href="/purchases"
          className="inline-flex h-11 items-center gap-1.5 text-[13.5px] font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Back to All Purchases
        </Link>
        <div className="rounded-[20px] border border-line bg-surface p-12 text-center text-muted">
          Purchase order not found.
        </div>
      </div>
    );
  }

  const headerStatus = getGrnHeaderStatus(po);
  const journeyStepIndex = deriveGrnJourneyStep(po);

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-[1360px] space-y-5 pb-28 xl:pb-14">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-muted">
        <Link href="/purchases" className="transition hover:text-[#6D28D9] dark:hover:text-violet-400">
          All Purchases
        </Link>
        <span aria-hidden="true">/</span>
        <Link href={`/purchases/${po.id}`} className="transition hover:text-[#6D28D9] dark:hover:text-violet-400">
          {po.number}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="font-semibold text-ink">Review GRN &amp; Receive</span>
      </nav>

      {/* 1. Header Card */}
      <div className="rounded-[20px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-[#D1FAE5] text-[#047857] dark:bg-emerald-950/60 dark:text-emerald-300">
              <PackageCheck className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[24px] font-bold leading-tight tracking-tight text-ink sm:text-[28px]">
                  Goods Receipt Inspection (GRN)
                </h1>
                <PoStatusPill label={headerStatus.label} tone={headerStatus.tone} />
              </div>

              {/* Info chips */}
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1 text-muted dark:bg-slate-800/80">
                  PO <strong className="font-bold text-ink">{po.number}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1 text-muted dark:bg-slate-800/80">
                  Supplier <strong className="font-bold text-ink">{po.supplier_name || "Supplier"}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1 text-muted dark:bg-slate-800/80">
                  Deliver to <strong className="font-bold text-ink">{po.store_name || "Warehouse"}</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Right-aligned Actions (same handlers as before) */}
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href={`/purchases/${po.id}`}
              className="inline-flex h-11 items-center justify-center rounded-[12px] border border-line bg-surface px-4 text-[13.5px] font-semibold text-ink transition hover:bg-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40"
            >
              Back to detail
            </Link>
            {!isGrnClosed && (
              <>
                <button
                  type="button"
                  onClick={fillAllOrdered}
                  className="inline-flex h-11 cursor-pointer items-center justify-center rounded-[12px] bg-[#F1EAFE] px-4 text-[13.5px] font-semibold text-[#5B21B6] transition hover:bg-[#E5D5FC] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40 dark:bg-violet-950/60 dark:text-violet-200 dark:hover:bg-violet-900/70"
                >
                  Accept all remaining qty
                </button>
                <button
                  type="submit"
                  disabled={submitting || isGrnClosed}
                  className="inline-flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-[12px] bg-[#047857] px-5 text-[13.5px] font-semibold text-white shadow-[0_4px_12px_rgba(4,120,87,0.25)] transition hover:bg-[#065F46] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#047857]/40 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{submitting ? "Posting GRN..." : "Verify GRN & add stock"}</span>
                </button>
              </>
            )}
            {isGrnClosed && (
              <span className="inline-flex h-11 items-center gap-1.5 rounded-[12px] border border-emerald-200 bg-emerald-50 px-4 text-[13px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                GRN Finalized ({po.status})
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 2. Order Journey Bar (derived from existing po.lifecycle_stage / po.status) */}
      <GrnJourneyBar activeStepIndex={journeyStepIndex} />

      {/* 3. Summary Tiles (4) */}
      <GrnSummaryTiles
        orderedUnits={summary.orderedUnits}
        goodUnits={summary.goodUnits}
        exceptionUnits={summary.exceptionUnits}
        goodValuePaise={summary.goodValuePaise}
      />

      {/* Main Responsive Two-Column Layout (1fr + 360px at >=1280px) */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[1fr_360px]">
        {/* Left Column: Line-by-Line Inspection + Remarks */}
        <div className="min-w-0 space-y-5">
          {/* 4. Line-by-Line Physical Inspection */}
          <section
            aria-label="Line-by-line physical inspection"
            className="rounded-[20px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] sm:p-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
              <h2 className="text-[16px] font-bold tracking-tight text-ink">
                Line-by-line physical inspection
              </h2>
              <p className="text-[12.5px] text-muted">
                Only verified good units are added to {po.store_name || "inventory"} stock.
              </p>
            </div>

            {lines.length === 0 ? (
              <div className="rounded-[16px] border border-dashed border-line bg-surface-muted/40 p-10 text-center text-[14px] text-muted">
                No product lines found on this purchase order.
              </div>
            ) : (
              <div className="space-y-4">
                {lines.map((line, idx) => (
                  <GrnLineCard key={line.id} line={line} index={idx} onChange={updateLine} />
                ))}
              </div>
            )}
          </section>

          {/* 6. Delivery Challan / Vehicle / Inspection Remarks */}
          <section className="rounded-[20px] border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(20,18,43,0.03)] sm:p-6">
            <label
              htmlFor="grn-challan-remarks"
              className="block text-[15px] font-bold tracking-tight text-ink"
            >
              Delivery challan / vehicle / inspection remarks
            </label>
            <textarea
              id="grn-challan-remarks"
              rows={3}
              value={challanNote}
              onChange={(e) => setChallanNote(e.target.value)}
              placeholder="Challan number, vehicle registration, temperature/seal verification..."
              className="mt-3 w-full rounded-[12px] border border-line bg-surface p-3.5 text-[14px] text-ink outline-none transition focus:border-[#6D28D9] focus:ring-2 focus:ring-[#6D28D9]/15"
            />
          </section>
        </div>

        {/* 5. Right Sticky Summary Panel + Policy */}
        <GrnReceiptSummary
          poNumber={po.number}
          storeName={po.store_name}
          inspectedCount={summary.inspectedCount}
          totalLineCount={lines.length}
          orderedUnits={summary.orderedUnits}
          goodUnits={summary.goodUnits}
          exceptionUnits={summary.exceptionUnits}
          goodValuePaise={summary.goodValuePaise}
          submitting={submitting}
        />
      </div>

      {/* Sticky Bottom Action Bar for Viewports < 1280px */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-4 py-3 shadow-[0_-6px_20px_rgba(20,18,43,0.08)] backdrop-blur-md xl:hidden">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted">
              Payable stock value
            </p>
            <p className="num truncate text-[17px] font-bold text-ink">
              {inrCompact(summary.goodValuePaise)}{" "}
              <span className="text-[12.5px] font-semibold text-[#047857] dark:text-emerald-400">
                (+{summary.goodUnits} units)
              </span>
            </p>
          </div>
          <button
            type="submit"
            disabled={submitting || isGrnClosed}
            className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-[#047857] px-5 text-[13.5px] font-semibold text-white shadow-[0_4px_12px_rgba(4,120,87,0.25)] transition hover:bg-[#065F46] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{isGrnClosed ? "GRN Finalized" : submitting ? "Posting GRN..." : "Verify GRN & add stock"}</span>
          </button>
        </div>
      </div>
    </form>
  );
}

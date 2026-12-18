"use client";

import { notify } from "@selfx/ui";
import { ArrowRight, CheckCircle2, Download, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

export interface PoQuickReceiveTarget {
  id: string;
  number: string;
  store_id: string;
  store_name?: string | null;
  supplier_name?: string | null;
}

interface PoLineRow {
  id: string;
  store_item_id: string;
  name: string;
  sku?: string | null;
  qty: number;
  received_qty: number;
  remaining_qty: number;
  unit: string;
  cost_paise: number;
}

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `grn-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function PoQuickReceiveModal({
  po,
  onClose,
  onReceived,
}: {
  po: PoQuickReceiveTarget | null;
  onClose: () => void;
  onReceived: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState<PoLineRow[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [updateItemCosts, setUpdateItemCosts] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [storeId, setStoreId] = useState("");
  const [storeName, setStoreName] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const clientUuidRef = useRef<string>(makeUuid());

  useEffect(() => {
    if (!po) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [po, onClose]);

  useEffect(() => {
    if (!po) return;
    const ctrl = new AbortController();
    clientUuidRef.current = makeUuid();
    setLoading(true);
    setLoadError(null);
    setLines([]);
    setQtyMap({});
    setUpdateItemCosts(true);
    setStoreId(po.store_id || "");
    setStoreName(po.store_name || "selected location");
    setSupplierName(po.supplier_name || "supplier");

    fetch(`/api/v1/purchases/${encodeURIComponent(po.id)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.data) {
          throw new Error(json?.error?.message || "Could not load purchase order items.");
        }
        return json.data;
      })
      .then((data) => {
        if (ctrl.signal.aborted) return;
        const purchase = data.purchase ?? {};
        if (purchase.store_id) setStoreId(String(purchase.store_id));
        if (purchase.store_name) setStoreName(String(purchase.store_name));
        if (purchase.supplier_name) setSupplierName(String(purchase.supplier_name));

        const rawLines: any[] = Array.isArray(data.lines) ? data.lines : [];
        const parsed: PoLineRow[] = rawLines.map((l) => {
          const ordered = Number(l.qty || 0);
          const received = Number(l.received_qty || 0);
          const remaining =
            l.remaining_qty != null
              ? Math.max(0, Number(l.remaining_qty))
              : Math.max(0, Number((ordered - received).toFixed(3)));
          return {
            id: String(l.id),
            store_item_id: String(l.store_item_id),
            name: String(l.name || l.product_name || l.sku || "Item"),
            sku: l.sku ? String(l.sku) : null,
            qty: ordered,
            received_qty: received,
            remaining_qty: remaining,
            unit: String(l.unit_short || l.unit || "pcs"),
            cost_paise: Number(l.cost_paise || 0),
          };
        });
        setLines(parsed);

        const initialQtys: Record<string, string> = {};
        for (const l of parsed) {
          initialQtys[l.id] = l.remaining_qty > 0 ? String(l.remaining_qty) : "0";
        }
        setQtyMap(initialQtys);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        setLoadError(err instanceof Error ? err.message : "Could not load purchase order items.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [po]);

  const unreceivedLines = useMemo(
    () => lines.filter((l) => l.remaining_qty > 0),
    [lines],
  );

  const totalToReceive = useMemo(
    () =>
      unreceivedLines.reduce((sum, l) => {
        const val = Number(qtyMap[l.id] || 0);
        return sum + (Number.isFinite(val) && val > 0 ? val : 0);
      }, 0),
    [unreceivedLines, qtyMap],
  );

  function fillRemaining() {
    setQtyMap((prev) => {
      const next = { ...prev };
      for (const l of unreceivedLines) {
        next[l.id] = String(l.remaining_qty);
      }
      return next;
    });
  }

  async function handleSubmit() {
    if (!po || submitting) return;
    const payloadLines = unreceivedLines
      .map((l) => ({
        line_id: l.id,
        store_item_id: l.store_item_id,
        received_qty: Math.max(0, Number(qtyMap[l.id] || 0)),
        qty: Math.max(0, Number(qtyMap[l.id] || 0)),
      }))
      .filter((l) => l.received_qty > 0);

    if (payloadLines.length === 0) {
      notify.error("Enter a received quantity greater than 0 for at least one item.");
      return;
    }

    setSubmitting(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const headers = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": getCsrf(),
      };
      const body = JSON.stringify({
        client_uuid: clientUuidRef.current,
        update_item_costs: updateItemCosts,
        lines: payloadLines,
      });

      const targetStoreId = storeId || po.store_id;
      let res = targetStoreId
        ? await fetch(
            `/api/v1/stores/${encodeURIComponent(targetStoreId)}/purchases/${encodeURIComponent(po.id)}/receive`,
            {
              method: "POST",
              credentials: "include",
              headers,
              body,
            },
          )
        : null;

      // Seamless fallback to legacy GRN route if /stores/{store}/purchases/{id}/receive is unavailable
      if (!res || res.status === 404 || res.status === 405) {
        res = await fetch(`/api/v1/purchases/${encodeURIComponent(po.id)}/goods-receipts`, {
          method: "POST",
          credentials: "include",
          headers,
          body,
        });
      }

      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Could not receive stock for this purchase order.");
        return;
      }

      notify.success(`Stock received for ${po.number} and added to ${storeName}.`);
      onReceived();
      onClose();
    } catch {
      notify.error("Network error while receiving purchase order stock.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!po) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Receive stock for ${po.number}`}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
      >
        {/* Header (Image 7 aesthetic in Console Purple) */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-ink">Receive stock</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Record what actually arrived from <strong className="font-semibold text-ink">{supplierName}</strong>.
                Stock is added to <strong className="font-semibold text-ink">{storeName}</strong>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receive modal"
            className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <div className="space-y-2.5 py-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-14 animate-pulse rounded-xl bg-surface-muted/70" />
              ))}
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {loadError}
            </div>
          ) : unreceivedLines.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 text-center dark:border-emerald-800/60 dark:bg-emerald-950/35">
              <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" />
              <p className="mt-2 text-sm font-semibold text-ink">All items already received</p>
              <p className="mt-0.5 text-xs text-muted">
                Every ordered quantity on {po.number} has already been posted to stock.
              </p>
            </div>
          ) : (
            <>
              {/* ITEMS header + Fill remaining */}
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                  Items ({unreceivedLines.length})
                </span>
                <button
                  type="button"
                  onClick={fillRemaining}
                  className="cursor-pointer rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 text-[11.5px] font-semibold text-accent transition hover:bg-accent/15"
                >
                  Fill remaining
                </button>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                {unreceivedLines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/70 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-ink">{line.name}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted tabular-nums">
                        Ordered {line.qty} {line.unit} ·{" "}
                        <span className="font-semibold text-accent">
                          {line.remaining_qty} {line.unit} left
                        </span>
                      </p>
                    </div>
                    <div className="relative w-28 shrink-0">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        aria-label={`Quantity received for ${line.name}`}
                        value={qtyMap[line.id] ?? "0"}
                        onChange={(e) =>
                          setQtyMap((prev) => ({
                            ...prev,
                            [line.id]: e.target.value,
                          }))
                        }
                        className="h-9 w-full rounded-xl border border-line bg-surface pl-3 pr-11 text-right text-[13px] font-semibold tabular-nums text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-medium text-muted">
                        {line.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Toggle card: Update item costs */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/70 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-ink">
                    Update item costs to this order&apos;s prices
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Updates the unit cost on each received item based on this PO&apos;s prices.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={updateItemCosts}
                  aria-label="Update item costs to this order's prices"
                  onClick={() => setUpdateItemCosts((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                    updateItemCosts ? "bg-accent" : "border border-line bg-surface-muted"
                  }`}
                >
                  <span
                    className={`inline-block size-4.5 transform rounded-full bg-white shadow transition ${
                      updateItemCosts ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </>
          )}

          {/* Subtle link to full GRN */}
          <div className="flex items-center justify-end">
            <Link
              href={`/purchases/${po.id}/receive`}
              onClick={onClose}
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-muted transition hover:text-accent"
            >
              Need batch/expiry or damaged split? Open full GRN
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9.5 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-surface-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading || submitting || unreceivedLines.length === 0 || totalToReceive <= 0}
            onClick={() => void handleSubmit()}
            className="inline-flex h-9.5 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            {submitting ? "Receiving..." : "Receive into stock"}
          </button>
        </div>
      </div>
    </div>
  );
}

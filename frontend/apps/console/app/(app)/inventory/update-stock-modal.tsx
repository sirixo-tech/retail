"use client";

import { FieldError, focusFirstInvalidField, notify, type FieldErrors } from "@selfx/ui";
import { ArrowDownToLine, ClipboardCheck, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

export type AdjustmentMode = "waste" | "count" | "receive";
export type ReasonCode =
  | "damaged"
  | "expired"
  | "lost"
  | "theft"
  | "found"
  | "count_correction"
  | "internal_use"
  | "manual_receive"
  | "other";

const REASON_OPTIONS_BY_MODE: Record<AdjustmentMode, { value: ReasonCode; label: string }[]> = {
  waste: [
    { value: "damaged", label: "Damaged" },
    { value: "expired", label: "Expired" },
    { value: "lost", label: "Lost / Missing" },
    { value: "theft", label: "Theft / Shrinkage" },
    { value: "internal_use", label: "Internal Use" },
    { value: "other", label: "Other" },
  ],
  count: [
    { value: "count_correction", label: "Physical Count Correction" },
    { value: "found", label: "Found Stock" },
    { value: "lost", label: "Missing / Shrinkage" },
    { value: "other", label: "Other" },
  ],
  receive: [
    { value: "manual_receive", label: "Manual Audited Receipt" },
    { value: "found", label: "Found Stock" },
    { value: "other", label: "Other" },
  ],
};

function defaultReasonForMode(mode: AdjustmentMode): ReasonCode {
  if (mode === "count") return "count_correction";
  if (mode === "receive") return "manual_receive";
  return "damaged";
}

export interface UpdateStockModalProps {
  open: boolean;
  storeId: string;
  storeName: string;
  item: {
    id: string;
    name: string;
    sku: string;
    on_hand: number;
    reserved?: number;
    available?: number;
    reorder_point: number;
    unit: string;
  } | null;
  canManualReceive?: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function UpdateStockModal({
  open,
  storeId,
  storeName,
  item,
  canManualReceive = true,
  onClose,
  onSaved,
}: UpdateStockModalProps) {
  const [mode, setMode] = useState<AdjustmentMode>("waste");
  const [qtyInput, setQtyInput] = useState("");
  const [reorderInput, setReorderInput] = useState("");
  const [reasonCode, setReasonCode] = useState<ReasonCode>("damaged");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [batches, setBatches] = useState<
    Array<{
      id: string;
      batch_number: string;
      expiry_date?: string | null;
      qty_remaining: number;
      status?: string;
    }>
  >([]);
  const [selectedBatchId, setSelectedBatchId] = useState("");

  // Reset all internal modal state whenever modal opens/closes or target item changes
  useEffect(() => {
    setMode("waste");
    setQtyInput("");
    setReorderInput("");
    setReasonCode("damaged");
    setNote("");
    setErrors({});
    setSaving(false);
    setSelectedBatchId("");
    setBatches([]);
    if (!open || !item?.id) return;
    let cancelled = false;
    fetch(`/api/v1/inventory/items/${encodeURIComponent(item.id)}/batches`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (cancelled) return;
        const rows = Array.isArray(body?.data) ? body.data : [];
        const active = rows
          .filter(
            (b: any) =>
              String(b.status ?? "active").toLowerCase() === "active" &&
              Number(b.qty_remaining ?? 0) > 0,
          )
          .map((b: any) => ({
            id: String(b.id),
            batch_number: String(b.batch_number || "BATCH"),
            expiry_date: b.expiry_date ?? null,
            qty_remaining: Number(b.qty_remaining ?? 0),
            status: String(b.status ?? "active"),
          }));
        setBatches(active);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, item?.id]);

  if (!open || !item) return null;

  const currentOnHand = Number.isFinite(item.on_hand) ? item.on_hand : 0;
  const currentReserved = Number.isFinite(item.reserved) ? Math.max(0, Number(item.reserved)) : 0;
  const parsedQty = qtyInput.trim() === "" ? 0 : Number(qtyInput);
  const validQty = Number.isFinite(parsedQty) && parsedQty >= 0;

  let delta = 0;
  let newOnHand = currentOnHand;
  if (validQty && qtyInput.trim() !== "") {
    if (mode === "waste") {
      delta = -Math.abs(parsedQty);
      newOnHand = currentOnHand + delta;
    } else if (mode === "receive") {
      delta = Math.abs(parsedQty);
      newOnHand = currentOnHand + delta;
    } else {
      newOnHand = parsedQty;
      delta = newOnHand - currentOnHand;
    }
  }

  const effectiveReorder =
    reorderInput.trim() === "" ? item.reorder_point : Number(reorderInput);

  function selectMode(nextMode: AdjustmentMode) {
    setMode(nextMode);
    setReasonCode(defaultReasonForMode(nextMode));
    setErrors({});
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!item) return;

    const nextErrors: FieldErrors = {};
    const reorderChanged =
      reorderInput.trim() !== "" &&
      Number.isFinite(effectiveReorder) &&
      effectiveReorder !== item.reorder_point;

    if (qtyInput.trim() !== "" && (!Number.isFinite(parsedQty) || parsedQty < 0)) {
      nextErrors.qty = "Enter a valid non-negative quantity.";
    } else if (mode === "count" && qtyInput.trim() !== "" && newOnHand + 0.0001 < currentReserved) {
      nextErrors.qty = `Counted quantity cannot be below reserved stock (${currentReserved} ${item.unit}).`;
    } else if (delta > 0 && !canManualReceive) {
      nextErrors.qty = "Positive stock adjustments require manual receive permission.";
    }
    if (delta === 0 && !reorderChanged) {
      nextErrors.qty = "Enter a quantity change or update the reorder level.";
    }
    if (!note.trim()) {
      nextErrors.note =
        mode === "receive"
          ? "Invoice / reference reason is required for audited manual stock receipt."
          : "A short reason note is required for the stock ledger audit trail.";
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      focusFirstInvalidField(nextErrors);
      return;
    }

    setSaving(true);
    try {
      const trimmedNote = note.trim();
      const res = await fetch(`/api/v1/stores/${storeId}/adjustments`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          store_item_id: item.id,
          batch_id: selectedBatchId || undefined,
          qty_delta: delta,
          counted_qty: mode === "count" && qtyInput.trim() !== "" ? parsedQty : undefined,
          adjustment_type: mode,
          reason_code: reasonCode,
          reorder_point: reorderChanged ? effectiveReorder : undefined,
          reason: trimmedNote,
          notes: trimmedNote,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || "Could not update stock.");
        return;
      }
      notify.ok(`Updated stock for ${item.name}.`);
      setQtyInput("");
      setReorderInput("");
      setNote("");
      setErrors({});
      await onSaved();
      onClose();
    } catch {
      notify.error("Network error while updating stock.");
    } finally {
      setSaving(false);
    }
  }

  const tiles: {
    id: AdjustmentMode;
    title: string;
    desc: string;
    icon: typeof Trash2;
    hidden?: boolean;
  }[] = [
    {
      id: "waste",
      title: "Waste / Damage",
      desc: "Remove spoiled, damaged or lost stock",
      icon: Trash2,
    },
    {
      id: "count",
      title: "Count",
      desc: "Set to the exact physically counted qty",
      icon: ClipboardCheck,
    },
    {
      id: "receive",
      title: "Manual Receive",
      desc: "Owner/Manager audited correction only",
      icon: ArrowDownToLine,
      hidden: !canManualReceive,
    },
  ];

  const reasonOptions = REASON_OPTIONS_BY_MODE[mode];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong">
              <SlidersHorizontal size={18} />
            </div>
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Update stock: {item.name}</h2>
              <p className="text-xs text-ink-2">
                Currently{" "}
                <strong className={`tabular-nums ${currentOnHand < 0 ? "text-danger" : "text-ink"}`}>
                  {currentOnHand} {item.unit}
                </strong>{" "}
                in <strong className="text-ink">{storeName}</strong>
                {currentReserved > 0 ? (
                  <>
                    {" "}
                    · <strong className="tabular-nums text-ink">{currentReserved} {item.unit}</strong> reserved
                  </>
                ) : null}
                .
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update stock modal"
            className="rounded-lg p-1 text-ink-2 hover:bg-surface-muted hover:text-ink cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Adjustment Type Tiles */}
        <div className="grid gap-2.5 sm:grid-cols-3">
          {tiles
            .filter((t) => !t.hidden)
            .map((t) => {
              const Icon = t.icon;
              const active = mode === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectMode(t.id)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition cursor-pointer ${
                    active
                      ? "border-accent bg-accent-soft/75 ring-1 ring-accent/30"
                      : "border-line bg-surface hover:bg-surface-muted/40"
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                    <Icon size={14} className={active ? "text-accent" : "text-ink-2"} />
                    <span>{t.title}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-ink-2">{t.desc}</p>
                </button>
              );
            })}
        </div>

        {/* Quantity & Reorder Level */}
        <div className="grid gap-3.5 sm:grid-cols-2">
          <div>
            <label htmlFor="qty" className="block text-xs font-semibold text-ink">
              {mode === "waste"
                ? "Quantity removed"
                : mode === "receive"
                  ? "Quantity received"
                  : "Counted quantity"}
            </label>
            <div className="relative mt-1">
              <input
                id="qty"
                name="qty"
                type="number"
                step="any"
                min="0"
                value={qtyInput}
                onChange={(e) => {
                  setQtyInput(e.target.value);
                  setErrors((p) => ({ ...p, qty: "" }));
                }}
                placeholder="0"
                className={`h-10 w-full rounded-xl border bg-bg pl-3 pr-14 text-sm font-medium tabular-nums text-ink outline-none focus:border-accent ${
                  errors.qty ? "border-danger" : "border-line"
                }`}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-2">
                {item.unit}
              </span>
            </div>
            <FieldError message={errors.qty} />
          </div>

          <div>
            <label htmlFor="reorder_level" className="block text-xs font-semibold text-ink">
              Reorder level
            </label>
            <div className="relative mt-1">
              <input
                id="reorder_level"
                name="reorder_level"
                type="number"
                step="any"
                min="0"
                value={reorderInput}
                onChange={(e) => setReorderInput(e.target.value)}
                placeholder={String(item.reorder_point)}
                className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-14 text-sm font-medium tabular-nums text-ink outline-none focus:border-accent"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-2">
                {item.unit}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-3">Low-stock warning at or below this level.</p>
          </div>
        </div>

        {/* Live Summary Strip (ON HAND / CHANGE / NEW ON HAND) */}
        <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-surface-muted/50 py-3 text-center">
          <div className="px-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">On hand</p>
            <p className={`mt-0.5 text-sm font-semibold tabular-nums ${currentOnHand < 0 ? "text-danger" : "text-ink"}`}>
              {currentOnHand} {item.unit}
            </p>
          </div>
          <div className="px-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">Change</p>
            <p
              className={`mt-0.5 text-sm font-semibold tabular-nums ${
                delta > 0 ? "text-ok" : delta < 0 ? "text-danger" : "text-ink-2"
              }`}
            >
              {delta > 0 ? `+${delta}` : delta} {item.unit}
            </p>
          </div>
          <div className="px-2">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">New on hand</p>
            <p className={`mt-0.5 text-sm font-semibold tabular-nums ${newOnHand < 0 ? "text-danger" : "text-ink"}`}>
              {newOnHand} {item.unit}
            </p>
          </div>
        </div>

        {/* Optional Batch Selector (syncs batch qty_remaining atomically) */}
        {batches.length > 0 ? (
          <div>
            <label htmlFor="adj_batch_id" className="block text-xs font-semibold text-ink">
              Batch # (Optional — keeps batch ledger in sync)
            </label>
            <select
              id="adj_batch_id"
              name="batch_id"
              value={selectedBatchId}
              onChange={(e) => setSelectedBatchId(e.target.value)}
              className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink outline-none focus:border-accent"
            >
              <option value="">Auto / FEFO (No specific batch selected)</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_number} — {b.qty_remaining} {item.unit} left
                  {b.expiry_date ? ` · Exp ${b.expiry_date.slice(0, 10)}` : ""}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/* Reason Code & Mandatory Note */}
        <div className="grid gap-3 sm:grid-cols-5">
          <div className="sm:col-span-2">
            <label htmlFor="reason_code" className="block text-xs font-semibold text-ink">
              Reason category
            </label>
            <select
              id="reason_code"
              name="reason_code"
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value as ReasonCode)}
              className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
            >
              {reasonOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="note" className="block text-xs font-semibold text-ink">
              Reason / Note *
            </label>
            <input
              id="note"
              name="note"
              type="text"
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setErrors((p) => ({ ...p, note: "" }));
              }}
              placeholder={
                mode === "receive"
                  ? "Invoice number, supplier ref, or correction..."
                  : "Reason, damage note, or who counted..."
              }
              className={`mt-1 h-10 w-full rounded-xl border bg-bg px-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent ${
                errors.note ? "border-danger" : "border-line"
              }`}
            />
            <FieldError message={errors.note} />
          </div>
        </div>

        {/* Footer Buttons */}
        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-10 flex-1 rounded-xl border border-line bg-surface text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-10 flex-1 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

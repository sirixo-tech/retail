"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

const DEFAULT_REASONS = [
  "Customer request",
  "Duplicate order",
  "Item unavailable",
  "Wrong order / mistake",
  "Payment issue",
  "Packing / dispatch issue",
  "Test / training order",
  "Other",
];

function formatMoneyFromPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface CancelOrderTarget {
  id: string;
  number: string;
  total_paise: number;
  payment_status?: string | null;
}

export function CancelOrderModal({
  target,
  busy = false,
  onClose,
  onConfirm,
}: {
  target: CancelOrderTarget | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (payload: { reason: string | null; comments: string | null; refund: boolean }) => void | Promise<void>;
}) {
  const [reason, setReason] = useState<string>("");
  const [comments, setComments] = useState<string>("");

  useEffect(() => {
    if (target) {
      setReason("");
      setComments("");
    }
  }, [target?.id]);

  if (!target) return null;

  const isPaid =
    target.payment_status === "paid" ||
    target.payment_status === "captured" ||
    target.payment_status === "partial";
  const amountLabel = formatMoneyFromPaise(target.total_paise || 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-order-modal-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-[460px] rounded-2xl border border-line bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-1 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-400 dark:ring-rose-800/60">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id="cancel-order-modal-title"
              className="text-base font-bold text-ink"
            >
              Cancel this order?
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-2">
              {isPaid ? (
                <>
                  Order <span className="font-semibold text-ink">{target.number}</span> is marked paid ({amountLabel}).{" "}
                  Cancel only keeps the payment on record, or cancel and refund to mark it refunded (return cash/card manually).
                </>
              ) : (
                <>
                  Order <span className="font-semibold text-ink">{target.number}</span> ({amountLabel}) will be cancelled and any stock reservations will be released.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-3 transition hover:bg-bg hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <p className="text-xs font-semibold text-ink">Cancel reason (optional)</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DEFAULT_REASONS.map((opt) => {
                const selected = reason === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={busy}
                    onClick={() => setReason((prev) => (prev === opt ? "" : opt))}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      selected
                        ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                        : "border-line bg-bg text-ink-2 hover:border-ink-3/50 hover:text-ink"
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="cancel-order-comments" className="block text-xs font-semibold text-ink">
              Additional comments (optional)
            </label>
            <textarea
              id="cancel-order-comments"
              rows={3}
              disabled={busy}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              placeholder="Add any extra detail for the audit trail..."
              className="mt-1.5 w-full resize-none rounded-xl border border-line bg-bg px-3 py-2 text-xs text-ink outline-none transition placeholder:text-ink-3 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
            />
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          {isPaid ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onConfirm({
                    reason: reason.trim() || null,
                    comments: comments.trim() || null,
                    refund: true,
                  })
                }
                className="flex h-10 w-full items-center justify-center rounded-xl bg-rose-600 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-60"
              >
                {busy ? "Cancelling..." : "Cancel & refund"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onConfirm({
                    reason: reason.trim() || null,
                    comments: comments.trim() || null,
                    refund: false,
                  })
                }
                className="flex h-10 w-full items-center justify-center rounded-xl border border-rose-200 bg-surface px-4 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-800/60 dark:text-rose-400 dark:hover:bg-rose-950/30"
              >
                {busy ? "Cancelling..." : "Cancel order"}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void onConfirm({
                  reason: reason.trim() || null,
                  comments: comments.trim() || null,
                  refund: false,
                })
              }
              className="flex h-10 w-full items-center justify-center rounded-xl bg-rose-600 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-60"
            >
              {busy ? "Cancelling..." : "Cancel order"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="flex h-10 w-full items-center justify-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-bg disabled:opacity-60"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

import { Modal } from "@selfx/ui";
import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";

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

  const isPaid =
    target?.payment_status === "paid" ||
    target?.payment_status === "captured" ||
    target?.payment_status === "partial";
  const amountLabel = formatMoneyFromPaise(target?.total_paise || 0);

  return (
    <Modal
      open={Boolean(target)}
      onClose={() => {
        if (!busy) onClose();
      }}
      closeOnBackdrop={!busy}
      closeOnEscape={!busy}
      title="Cancel this order?"
      eyebrow="ORDER CANCELLATION"
      description={
        target
          ? isPaid
            ? `Order ${target.number} is marked paid (${amountLabel}). Choose whether to keep the payment on record or mark it refunded.`
            : `Order ${target.number} (${amountLabel}) will be cancelled and any stock reservations will be released.`
          : undefined
      }
      icon={<AlertTriangle className="size-4" />}
      headerBadge={target ? target.number : undefined}
      tone="danger"
      size="sm"
    >
      {target ? (
        <div className="space-y-4">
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
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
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

          <div className="flex flex-col gap-2 pt-2 border-t border-line">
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
                  className="flex h-10 w-full cursor-pointer items-center justify-center rounded-xl bg-rose-600 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-60"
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
                  className="flex h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-rose-200 bg-surface px-4 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-800/60 dark:text-rose-400 dark:hover:bg-rose-950/30"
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
                className="flex h-10 w-full cursor-pointer items-center justify-center rounded-xl bg-rose-600 px-4 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700 disabled:opacity-60"
              >
                {busy ? "Cancelling..." : "Cancel order"}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="flex h-10 w-full cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:bg-bg disabled:opacity-60"
            >
              Keep order
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

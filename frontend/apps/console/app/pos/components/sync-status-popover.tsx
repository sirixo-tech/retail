"use client";

import { ChevronRight, CloudCheck, CloudOff, CloudUpload, ExternalLink, Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function PosSyncStatusPopover({
  online,
  pendingCount,
  rejectedCount,
  syncing,
  onSyncNow,
  onOpen,
}: {
  online: boolean;
  pendingCount: number;
  rejectedCount: number;
  syncing: boolean;
  onSyncNow: () => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popupWidth = 312;
    const margin = 12;
    const left = Math.max(
      margin,
      Math.min(rect.right - popupWidth, window.innerWidth - popupWidth - margin),
    );
    setCoords({
      top: rect.bottom + 8,
      left,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    onOpenRef.current?.();

    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (
        buttonRef.current?.contains(target) ||
        dialogRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  const badgeCount = pendingCount + rejectedCount;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        title={online ? "Offline Sales & Sync Status" : "You're offline — click to view queued sales"}
        aria-label={online ? "Sync status: Online" : "Sync status: Offline"}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`pos-icon-btn relative grid size-9 cursor-pointer place-items-center rounded-[10px] border transition ${
          !online
            ? "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300"
            : badgeCount > 0
              ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300"
              : "border-[#e2e8f0] bg-white text-emerald-600 hover:border-indigo-300 hover:bg-emerald-50/40 dark:border-slate-700 dark:bg-[#1e293b] dark:text-emerald-400"
        }`}
      >
        {online ? (
          <CloudCheck className="h-[17px] w-[17px]" strokeWidth={2} />
        ) : (
          <CloudOff className="h-[17px] w-[17px]" strokeWidth={2} />
        )}
        {online && badgeCount === 0 ? (
          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1e293b]" />
        ) : null}
        {badgeCount > 0 ? (
          <span className="num absolute -top-1.5 -right-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#6D28D9] px-1 text-[10px] font-bold text-white ring-2 ring-white shadow-xs dark:ring-[#1e293b]">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        ) : null}
      </button>

      {open && coords && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={dialogRef}
              role="dialog"
              aria-label="POS sync status"
              style={{ top: coords.top, left: coords.left }}
              className="fixed z-[9999] w-[312px] rounded-[20px] border border-line bg-surface p-3.5 shadow-[0_18px_48px_rgba(20,18,43,0.18)] dark:shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
            >
              {/* Status Banner matching Image 1 */}
              {!online ? (
                <div className="flex items-start gap-3 rounded-[14px] bg-[#FFE4E6]/75 p-3 dark:bg-rose-950/50">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#BE123C] shadow-2xs dark:bg-rose-900/60 dark:text-rose-200">
                    <CloudOff className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold leading-snug text-[#881337] dark:text-rose-100">
                      You&apos;re offline
                    </p>
                    <p className="mt-0.5 text-[12px] leading-snug text-[#9F1239]/85 dark:text-rose-200/85">
                      Sales are saved on this device and upload automatically when the connection is back.
                    </p>
                  </div>
                </div>
              ) : badgeCount > 0 ? (
                <div className="flex items-start gap-3 rounded-[14px] bg-[#FEF3C7]/85 p-3 dark:bg-amber-950/50">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#B45309] shadow-2xs dark:bg-amber-900/60 dark:text-amber-200">
                    <CloudUpload className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold leading-snug text-[#78350F] dark:text-amber-100">
                      Pending sync
                    </p>
                    <p className="mt-0.5 text-[12px] leading-snug text-[#92400E]/85 dark:text-amber-200/85">
                      {pendingCount} waiting to upload{rejectedCount > 0 ? ` · ${rejectedCount} not synced` : ""}.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 rounded-[14px] bg-[#ECFDF5] p-3 dark:bg-emerald-950/50">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#15803D] shadow-2xs dark:bg-emerald-900/60 dark:text-emerald-200">
                    <CloudCheck className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold leading-snug text-ink">
                      All sales are synced
                    </p>
                    <p className="mt-0.5 text-[12px] leading-snug text-muted">
                      Nothing is waiting on this device.
                    </p>
                  </div>
                </div>
              )}

              {/* Counters matching Image 1 */}
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <div className="rounded-[12px] border border-line bg-surface px-3.5 py-2.5">
                  <div className="num text-[19px] font-bold leading-tight text-ink">{pendingCount}</div>
                  <div className="mt-0.5 text-[12px] text-muted">Waiting to upload</div>
                </div>
                <div className="rounded-[12px] border border-line bg-surface px-3.5 py-2.5">
                  <div className="num text-[19px] font-bold leading-tight text-ink">{rejectedCount}</div>
                  <div className="mt-0.5 text-[12px] text-muted">Not synced</div>
                </div>
              </div>

              {/* Sync Now CTA matching Image 1 */}
              <button
                type="button"
                disabled={!online || syncing}
                onClick={() => onSyncNow()}
                className="mt-3 flex w-full cursor-pointer flex-col items-center justify-center rounded-[12px] bg-[#6D28D9] px-4 py-2.5 text-white shadow-xs transition hover:bg-[#5B21B6] disabled:cursor-not-allowed disabled:opacity-55"
              >
                <span className="inline-flex items-center gap-2 text-[13.5px] font-semibold">
                  {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                  {syncing ? "Syncing..." : "Sync now"}
                </span>
                {!online ? (
                  <span className="mt-0.5 text-[11px] font-normal text-white/85">
                    Available when the connection is back
                  </span>
                ) : null}
              </button>

              {/* Open Offline Sales Page Link matching Image 1 */}
              <Link
                href="/pos/offline-sales"
                onClick={() => setOpen(false)}
                className="mt-2.5 flex items-center justify-between rounded-[12px] px-2.5 py-2 transition hover:bg-surface-muted"
              >
                <span className="flex items-start gap-2.5">
                  <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                  <span>
                    <span className="block text-[13.5px] font-semibold leading-snug text-ink">
                      Open Offline Sales page
                    </span>
                    <span className="block text-[11.5px] leading-snug text-muted">
                      Every till &middot; retry or discard rejected sales
                    </span>
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
              </Link>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

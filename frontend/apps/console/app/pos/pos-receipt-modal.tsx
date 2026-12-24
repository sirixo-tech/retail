"use client";

import { formatInr } from "@selfx/types";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  Minus,
  Plus,
  Printer,
  QrCode,
  X,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type {
  KioskQrReceipt,
  KioskQrResult,
  PrintStatusBanner,
  VariantModalGroup,
} from "./pos-types";
import { getEffectiveAvailable, isItemOutOfStock } from "./pos-helpers";

export type PosVariantPickerModalProps = {
  group: VariantModalGroup | null;
  selectedVariantId: string;
  setSelectedVariantId: (id: string) => void;
  variantQty: number;
  setVariantQty: Dispatch<SetStateAction<number>>;
  lines: Record<string, number>;
  isDark: boolean;
  onClose: () => void;
  onAdd: (variantId: string, qty: number, label: string) => boolean | void;
};

export function PosVariantPickerModal({
  group,
  selectedVariantId,
  setSelectedVariantId,
  variantQty,
  setVariantQty,
  lines,
  isDark,
  onClose,
  onAdd,
}: PosVariantPickerModalProps) {
  if (!group) return null;

  const firstInStockVariant = group.variants.find((v) => !isItemOutOfStock(v));
  const selectedVariant =
    group.variants.find((v) => v.id === selectedVariantId) ||
    firstInStockVariant ||
    group.variants[0];
  const selectedVariantOos = selectedVariant ? isItemOutOfStock(selectedVariant) : true;
  const selectedVariantPrice = selectedVariant?.paise ?? 0;
  const modalTotalPaise = selectedVariantPrice * variantQty;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className={`relative w-full max-w-lg rounded-2xl shadow-2xl border overflow-hidden transition-all ${
          isDark
            ? "bg-[#111827] border-slate-800 text-slate-100"
            : "bg-white border-slate-200 text-slate-900"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header: Image + Title + Category + Selected Price */}
        <div
          className={`flex items-start justify-between gap-4 p-5 border-b ${
            isDark
              ? "border-slate-800 bg-slate-900/60"
              : "border-slate-100 bg-slate-50/50"
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`size-16 shrink-0 overflow-hidden rounded-xl border flex items-center justify-center ${
                isDark ? "border-slate-800 bg-slate-800" : "border-slate-200 bg-white"
              }`}
            >
              {group.image ? (
                <img
                  src={group.image}
                  alt={group.parentName}
                  className="size-full object-cover"
                />
              ) : (
                <span className="text-xl font-bold text-indigo-500">
                  {group.parentName.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <h3
                className={`font-bold text-base sm:text-lg leading-tight truncate ${
                  isDark ? "text-white" : "text-slate-900"
                }`}
              >
                {group.parentName}
              </h3>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {group.category || "Select pack size / weight"}
              </p>
              <div className="mt-1 text-base font-extrabold text-indigo-600 dark:text-indigo-400">
                {formatInr(selectedVariantPrice)}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`rounded-full p-1.5 transition cursor-pointer ${
              isDark
                ? "text-slate-400 hover:bg-slate-800 hover:text-white"
                : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            }`}
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[60vh] overflow-y-auto">
          {/* Step 1: Choose Variant (Required) */}
          <div>
            <div className="flex items-center gap-2 mb-2.5">
              <span className="flex size-5 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-bold text-white">
                1
              </span>
              <span
                className={`text-xs font-bold uppercase tracking-wider ${
                  isDark ? "text-slate-200" : "text-slate-700"
                }`}
              >
                Choose Variant
              </span>
              <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400 px-1.5 py-0.2 rounded">
                *Required
              </span>
            </div>

            <div className="space-y-2">
              {group.variants.map((v) => {
                const vOos = isItemOutOfStock(v);
                const vAvail = getEffectiveAvailable(v);
                const isSelected = selectedVariant?.id === v.id;
                const inCart = lines[v.id] ?? 0;
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={vOos}
                    onClick={() => {
                      if (!vOos) setSelectedVariantId(v.id);
                    }}
                    className={`flex w-full items-center justify-between p-3 rounded-xl border text-left transition ${
                      vOos
                        ? isDark
                          ? "border-slate-800 bg-slate-900/30 opacity-60 cursor-not-allowed"
                          : "border-slate-200 bg-slate-50/70 opacity-60 cursor-not-allowed"
                        : isSelected
                          ? isDark
                            ? "border-indigo-500 bg-indigo-950/30 ring-1 ring-indigo-500/50 cursor-pointer"
                            : "border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-500/20 shadow-2xs cursor-pointer"
                          : isDark
                            ? "border-slate-800 bg-slate-900/40 hover:border-slate-700 hover:bg-slate-900 cursor-pointer"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Custom Radio Circle */}
                      <div
                        className={`size-4.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          vOos
                            ? "border-slate-400/50"
                            : isSelected
                              ? "border-indigo-600 dark:border-indigo-400"
                              : isDark
                                ? "border-slate-600"
                                : "border-slate-300"
                        }`}
                      >
                        {!vOos && isSelected && (
                          <div className="size-2 rounded-full bg-indigo-600 dark:bg-indigo-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-xs sm:text-[13px] font-bold truncate ${
                              isDark ? "text-white" : "text-slate-900"
                            }`}
                          >
                            {v.variant_label || v.name}
                          </span>
                          {vOos ? (
                            <span className="rounded-full bg-rose-600 px-1.5 py-0.2 text-[9.5px] font-bold text-white">
                              Out of Stock
                            </span>
                          ) : null}
                          {inCart > 0 && (
                            <span className="rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 px-1.5 py-0.2 text-[9.5px] font-bold">
                              {inCart} in cart
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-slate-500 flex items-center gap-2 mt-0.5">
                          <span className="font-mono">SKU: {v.sku}</span>
                          <span>·</span>
                          {vOos ? (
                            <span className="font-semibold text-rose-500">Out of Stock</span>
                          ) : v.trackStock === false ? (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">In Stock</span>
                          ) : (
                            <span>
                              Stock:{" "}
                              <strong className={isDark ? "text-slate-300" : "text-slate-700"}>
                                {Number.isInteger(vAvail) ? vAvail : Number(vAvail.toFixed(2))}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="text-xs sm:text-[13.5px] font-bold text-indigo-600 dark:text-indigo-400">
                        {formatInr(v.paise)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Quantity Stepper */}
          <div>
            <div className="flex items-center gap-2 mb-2.5">
              <span className="flex size-5 items-center justify-center rounded-full bg-indigo-600 text-[10px] font-bold text-white">
                2
              </span>
              <span
                className={`text-xs font-bold uppercase tracking-wider ${
                  isDark ? "text-slate-200" : "text-slate-700"
                }`}
              >
                Quantity
              </span>
            </div>

            <div className="flex items-center gap-3">
              <div
                className={`inline-flex items-center rounded-xl border p-1 ${
                  isDark ? "border-slate-800 bg-slate-900" : "border-slate-200 bg-white"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setVariantQty((q) => Math.max(1, q - 1))}
                  disabled={variantQty <= 1}
                  className={`size-8 rounded-lg flex items-center justify-center font-bold text-base transition disabled:opacity-30 cursor-pointer ${
                    isDark
                      ? "hover:bg-slate-800 text-slate-200"
                      : "hover:bg-slate-100 text-slate-700"
                  }`}
                >
                  <Minus size={14} />
                </button>
                <span
                  className={`w-12 text-center text-sm font-extrabold ${
                    isDark ? "text-white" : "text-slate-900"
                  }`}
                >
                  {variantQty}
                </span>
                <button
                  type="button"
                  onClick={() => setVariantQty((q) => q + 1)}
                  className={`size-8 rounded-lg flex items-center justify-center font-bold text-base transition cursor-pointer ${
                    isDark
                      ? "hover:bg-slate-800 text-slate-200"
                      : "hover:bg-slate-100 text-slate-700"
                  }`}
                >
                  <Plus size={14} />
                </button>
              </div>
              <span className="text-xs text-slate-500">Units to add</span>
            </div>
          </div>
        </div>

        {/* Footer: Dynamic Total & Add to Ticket button */}
        <div
          className={`flex items-center justify-between p-4 border-t ${
            isDark
              ? "border-slate-800 bg-slate-900/80"
              : "border-slate-100 bg-slate-50/80"
          }`}
        >
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
              Total
            </span>
            <span
              className={`text-base sm:text-lg font-extrabold ${
                isDark ? "text-white" : "text-slate-900"
              }`}
            >
              {formatInr(modalTotalPaise)}
            </span>
          </div>

          <button
            type="button"
            disabled={selectedVariantOos || !selectedVariant}
            onClick={() => {
              if (!selectedVariant || selectedVariantOos) return;
              const added = onAdd(
                selectedVariant.id,
                variantQty,
                selectedVariant.variant_label || selectedVariant.name || "variant",
              );
              if (added !== false) {
                onClose();
              }
            }}
            className="rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-98 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-md hover:shadow-indigo-500/20 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {selectedVariantOos ? "Out of Stock" : "Add to ticket"}
          </button>
        </div>
      </div>
    </div>
  );
}

export type PosPrintStatusOverlaysProps = {
  printStatus: PrintStatusBanner | null;
  printFallbackPrompt: string | null;
  printFallbackSaleId: string | null;
  lastSaleId: string | null;
  onDismissFallback: () => void;
  onPrintInBrowser: (saleId: string) => void;
  onViewReceipt: (saleId: string) => void;
};

export function PosPrintStatusOverlays({
  printStatus,
  printFallbackPrompt,
  printFallbackSaleId,
  lastSaleId,
  onDismissFallback,
  onPrintInBrowser,
  onViewReceipt,
}: PosPrintStatusOverlaysProps) {
  return (
    <>
      {printStatus?.type === "queued" ? (
        <div
          data-testid="print-job-queued"
          className="fixed bottom-5 left-5 z-50 flex items-center gap-2.5 rounded-[12px] border border-indigo-200 bg-white px-4 py-3 text-xs font-semibold text-indigo-900 shadow-xl"
        >
          <span className="size-2 rounded-full bg-indigo-500 animate-ping" />
          <span>{printStatus.message}</span>
        </div>
      ) : null}

      {printStatus?.type === "success" ? (
        <div
          data-testid="print-job-success"
          className="fixed bottom-5 left-5 z-50 flex items-center gap-2.5 rounded-[12px] border border-emerald-200 bg-white px-4 py-3 text-xs font-semibold text-emerald-900 shadow-xl"
        >
          <span className="size-2 rounded-full bg-emerald-500" />
          <span>{printStatus.message}</span>
        </div>
      ) : null}

      {printFallbackPrompt ? (
        <div
          data-testid="print-fallback-dialog"
          className="fixed bottom-5 right-5 z-50 flex max-w-md flex-col gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-amber-950">Printer App Offline</p>
              <p className="mt-0.5">{printFallbackPrompt}</p>
            </div>
            <button
              type="button"
              onClick={onDismissFallback}
              className="shrink-0 cursor-pointer rounded-lg bg-amber-200/70 px-2 py-1 text-[11px] font-bold text-amber-900 transition hover:bg-amber-200"
            >
              Dismiss
            </button>
          </div>
          {printFallbackSaleId || lastSaleId ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const targetId = printFallbackSaleId || lastSaleId;
                  onDismissFallback();
                  if (targetId) onPrintInBrowser(targetId);
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-700 px-3 text-[11px] font-semibold text-white transition hover:bg-amber-800"
              >
                <Printer size={12} />
                Print in browser
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetId = printFallbackSaleId || lastSaleId;
                  onDismissFallback();
                  if (targetId) onViewReceipt(targetId);
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-400 bg-surface px-3 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-100"
              >
                View receipt
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export type PosUpiQrModalProps = {
  open: boolean;
  onClose: () => void;
  posTempOrderRef: string;
  totalDuePaise: number;
  qrTimerSeconds: number;
  posUpiQrUrl: string | null;
  upiQrError: string | null;
  storeUpiVpa: string;
  storePayeeName: string;
  storeName: string;
  onPrintQrSlip: () => void;
  onConfirmPayment: () => void;
};

export function PosUpiQrModal({
  open,
  onClose,
  posTempOrderRef,
  totalDuePaise,
  qrTimerSeconds,
  posUpiQrUrl,
  upiQrError,
  storeUpiVpa,
  storePayeeName,
  storeName,
  onPrintQrSlip,
  onConfirmPayment,
}: PosUpiQrModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white rounded-3xl shadow-2xl p-6 relative border border-slate-100 flex flex-col items-center text-center animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 h-8 w-8 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-500 flex items-center justify-center transition cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <h3 className="text-base font-extrabold text-slate-900 tracking-tight">
          Scan to pay with UPI QR
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Order {posTempOrderRef} · {formatInr(totalDuePaise)}
        </p>

        <div className="mt-4 flex items-center justify-center gap-2">
          <div className="h-7 w-7 rounded-full bg-[#5f259f] flex items-center justify-center p-1 text-white">
            <img
              src="/logos/phonepe.svg"
              alt="PhonePe"
              className="h-full w-full object-contain"
            />
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {Math.floor(qrTimerSeconds / 60)}:
            {String(qrTimerSeconds % 60).padStart(2, "0")}
          </span>
        </div>

        <div className="mt-4 p-3 bg-white rounded-2xl border border-slate-200 shadow-2xs">
          {posUpiQrUrl ? (
            <img
              src={posUpiQrUrl}
              alt="UPI QR Code"
              className="h-56 w-56 object-contain rounded-lg"
            />
          ) : (
            <div className="h-56 w-56 flex flex-col items-center justify-center text-xs text-slate-500 gap-2 px-3 text-center">
              {upiQrError ? (
                <span>{upiQrError}</span>
              ) : (
                <>
                  <QrCode className="h-12 w-12 animate-pulse text-slate-300" />
                  <span>Generating QR...</span>
                </>
              )}
            </div>
          )}
        </div>

        {storeUpiVpa.includes("@") && (
          <div className="mt-3 text-xs text-slate-600">
            <span className="text-slate-400">UPI ID: </span>
            <span className="font-mono font-bold text-slate-800">{storeUpiVpa}</span>
          </div>
        )}

        {storeUpiVpa.includes("@") && (
          <a
            href={`upi://pay?pa=${encodeURIComponent(storeUpiVpa)}&pn=${encodeURIComponent(
              storePayeeName || storeName || "Retail Store",
            )}&am=${(totalDuePaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(
              posTempOrderRef,
            )}`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:underline cursor-pointer"
          >
            <span>Open UPI app</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}

        <div className="mt-3 flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
          <span>Waiting for payment confirmation...</span>
        </div>

        <div className="mt-5 w-full flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={onPrintQrSlip}
            className="h-10 px-3.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 transition cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print QR</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-3 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
            >
              Cancel payment
            </button>
            <button
              type="button"
              onClick={onConfirmPayment}
              className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white shadow-xs transition cursor-pointer flex items-center gap-1"
            >
              <Check className="h-3.5 w-3.5 stroke-[3]" />
              <span>Payment Received</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type PosKioskHandoverModalProps = {
  open: boolean;
  onClose: () => void;
  kioskQrInput: string;
  setKioskQrInput: (val: string) => void;
  kioskQrBusy: boolean;
  kioskQrResult: KioskQrResult | null;
  onValidate: (
    rawCode: string,
    opts?: { reprint?: boolean; collectPayment?: boolean },
  ) => void;
  onPrintHandover: (rec: KioskQrReceipt) => void;
};

export function PosKioskHandoverModal({
  open,
  onClose,
  kioskQrInput,
  setKioskQrInput,
  kioskQrBusy,
  kioskQrResult,
  onValidate,
  onPrintHandover,
}: PosKioskHandoverModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs">
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl max-h-[90vh]">
        <div className="flex items-center justify-between border-b border-line bg-accent px-5 py-4 text-accent-ink">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-white/15">
              <QrCode size={18} />
            </span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">
                Kiosk Counter Handover
              </p>
              <h3 className="text-[15px] font-semibold">Validate Kiosk Pickup QR</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Kiosk QR modal"
            className="grid size-8 cursor-pointer place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
          >
            <X size={15} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onValidate(kioskQrInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              autoFocus
              value={kioskQrInput}
              onChange={(e) => setKioskQrInput(e.target.value)}
              placeholder="Scan or type KSK-... QR code"
              className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 font-mono text-sm text-ink outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={kioskQrBusy || !kioskQrInput.trim()}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {kioskQrBusy ? "Checking..." : "Validate"}
            </button>
          </form>

          {kioskQrResult?.status === "verified" && kioskQrResult.receipt ? (
            <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10.5px] font-bold uppercase text-white">
                      <CheckCircle2 size={11} />
                      {kioskQrResult.receipt.payment_status || "PAID & VERIFIED"}
                    </span>
                    {kioskQrResult.receipt.display_token || kioskQrResult.receipt.token_number ? (
                      <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-xs font-bold text-surface">
                        TOKEN #{kioskQrResult.receipt.display_token || kioskQrResult.receipt.token_number}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-ink">
                    Order {kioskQrResult.receipt.order_number}
                  </p>
                  <p className="text-xs text-muted">
                    Customer: {kioskQrResult.receipt.customer_name || "Kiosk Guest"}
                    {kioskQrResult.receipt.customer_phone
                      ? ` · ${kioskQrResult.receipt.customer_phone}`
                      : ""}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-base font-bold tabular-nums text-ink">
                    {formatInr(kioskQrResult.receipt.total_paise)}
                  </p>
                  <p className="text-[11px] uppercase text-muted">
                    {kioskQrResult.receipt.payment_method || "PREPAID"}
                  </p>
                </div>
              </div>

              {kioskQrResult.receipt.stamp_text ? (
                <div className="rounded-lg border border-emerald-300 bg-surface px-3 py-1.5 text-center text-[11px] font-bold uppercase tracking-wide text-emerald-800 dark:border-emerald-800 dark:text-emerald-300">
                  {kioskQrResult.receipt.stamp_text}
                </div>
              ) : null}

              <div className="space-y-1.5 rounded-xl border border-line bg-surface p-3">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">
                  Serving Checklist ({kioskQrResult.receipt.lines.length} items)
                </p>
                {kioskQrResult.receipt.lines.map((line, i) => (
                  <div key={i} className="flex items-center justify-between text-xs text-ink">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Check size={13} className="text-emerald-600" />
                      {line.qty}× {line.name}
                    </span>
                    <span className="tabular-nums font-semibold">{formatInr(line.total)}</span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11.5px] font-medium text-emerald-800 dark:text-emerald-300">
                  {kioskQrResult.agentOnline
                    ? "Counter handover slip queued to Print Agent."
                    : "Print Agent offline — use thermal popup below."}
                </span>
                <button
                  type="button"
                  onClick={() => onPrintHandover(kioskQrResult.receipt!)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-xs font-semibold text-accent-ink transition hover:opacity-95"
                >
                  <Printer size={13} />
                  Print Handover Slip
                </button>
              </div>
            </div>
          ) : kioskQrResult?.status === "already_redeemed" ? (
            <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/40">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                <div>
                  <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                    QR Already Redeemed
                  </p>
                  <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                    {kioskQrResult.message}
                  </p>
                  {kioskQrResult.validatedAt || kioskQrResult.validatedBy ? (
                    <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
                      {kioskQrResult.validatedBy
                        ? `Redeemed by ${kioskQrResult.validatedBy}`
                        : "Previously redeemed"}
                      {kioskQrResult.validatedAt
                        ? ` on ${new Date(kioskQrResult.validatedAt).toLocaleString("en-IN")}`
                        : ""}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={kioskQrBusy}
                  onClick={() => onValidate(kioskQrResult.qrCode, { reprint: true })}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-surface px-3.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                >
                  <Printer size={13} />
                  Reprint Store Copy
                </button>
              </div>
            </div>
          ) : kioskQrResult?.status === "payment_required" ? (
            <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/40">
              <div className="flex items-start gap-2.5">
                <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                <div>
                  <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                    Payment Pending at Counter
                  </p>
                  <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                    {kioskQrResult.message}
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={kioskQrBusy}
                  onClick={() => onValidate(kioskQrResult.qrCode, { collectPayment: true })}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-xs font-semibold text-accent-ink transition hover:opacity-95 disabled:opacity-50"
                >
                  Confirm Counter Payment &amp; Print
                </button>
              </div>
            </div>
          ) : kioskQrResult?.status === "error" ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {kioskQrResult.message}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-line bg-surface-muted/30 p-5 text-center text-xs text-muted">
              Scan a customer&apos;s <span className="font-mono font-semibold text-ink">KSK-*</span>{" "}
              slip with your USB barcode scanner or type the code above to verify payment and print
              the counter handover slip.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

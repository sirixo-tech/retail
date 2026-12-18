"use client";

import { formatInr } from "@selfx/types";
import {
  Check,
  Plug,
  Printer,
  Scale,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { ScaleParity, ScaleSerialConfig, ScaleUnitMode } from "../lib/weighing-scale";
import type { Item, ShiftSummary } from "./pos-types";

export type PosShiftPanelProps = {
  shiftOpen: boolean;
  shiftSummary: ShiftSummary | null;
  noteCounts: Record<number, string>;
  setNoteCounts: Dispatch<SetStateAction<Record<number, string>>>;
  cashRupees: string;
  setCashRupees: (val: string) => void;
  cashReason: string;
  setCashReason: (val: string) => void;
  openingRupees: string;
  setOpeningRupees: (val: string) => void;
  onMoveCash: (direction: "in" | "out") => void;
  onPrintShiftReport: () => void;
  onCloseShift: () => void;
  onOpenShift: () => void;
  onClosePanel: () => void;
};

export function PosShiftPanel({
  shiftOpen,
  shiftSummary,
  noteCounts,
  setNoteCounts,
  cashRupees,
  setCashRupees,
  cashReason,
  setCashReason,
  openingRupees,
  setOpeningRupees,
  onMoveCash,
  onPrintShiftReport,
  onCloseShift,
  onOpenShift,
  onClosePanel,
}: PosShiftPanelProps) {
  if (!shiftOpen) {
    return (
      <form
        className="p-6 max-w-md mx-auto"
        onSubmit={(event) => {
          event.preventDefault();
          onOpenShift();
        }}
      >
        <h2 className="text-lg font-bold text-slate-900">Open Shift</h2>
        <p className="mt-1 text-xs text-muted">
          Enter the cash in the drawer before taking the first order.
        </p>
        <label className="mt-4 block text-[13px] font-medium text-ink">
          Opening cash, rupees
          <input
            value={openingRupees}
            onChange={(event) => setOpeningRupees(event.target.value)}
            placeholder="0.00"
            className="num mt-1 h-10 w-full rounded-[8px] border border-[#eceef3] px-3 text-sm text-ink focus:border-indigo-500 focus:outline-none"
          />
        </label>
        <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onClosePanel}
            className="h-9 cursor-pointer rounded-[8px] border border-[#eceef3] px-4 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-9 cursor-pointer rounded-[8px] bg-accent px-4 text-xs font-semibold text-accent-ink"
          >
            Open shift
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="p-6 max-w-lg mx-auto">
      {/* Header matching Image 3 */}
      <div className="flex items-start justify-between border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-[17px] font-bold text-slate-900">Shift summary</h2>
          <p className="mt-0.5 text-[12px] text-slate-500">
            Opened{" "}
            {shiftSummary?.opened_at
              ? new Date(shiftSummary.opened_at).toLocaleString("en-US", {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "Today"}{" "}
            · {shiftSummary?.opened_by_name || "support"} · Opening balance{" "}
            {formatInr(shiftSummary?.opening_cash_paise ?? 0)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClosePanel}
          className="grid size-7 place-items-center rounded-lg bg-rose-50 text-rose-500 hover:bg-rose-100 cursor-pointer"
        >
          <X size={15} />
        </button>
      </div>

      <div className="my-4 space-y-4">
        {/* Sales This Shift */}
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            SALES THIS SHIFT
          </span>
          <p className="num text-3xl font-extrabold tracking-tight text-slate-900 mt-0.5">
            {formatInr(shiftSummary?.sales_this_shift_paise ?? 0)}
          </p>
          <p className="text-[11.5px] text-slate-500 mt-0.5">
            {shiftSummary?.paid_orders_count ?? 0} paid orders ·{" "}
            {shiftSummary?.unpaid_orders_count ?? 0} unpaid (
            {formatInr(shiftSummary?.unpaid_orders_paise ?? 0)})
          </p>
        </div>

        {/* By Payment Method */}
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            BY PAYMENT METHOD
          </span>
          <div className="mt-1.5 space-y-1 text-[12.5px]">
            {(shiftSummary?.by_payment_method &&
            shiftSummary.by_payment_method.length > 0
              ? shiftSummary.by_payment_method
              : [{ method: "Cash", count: 0, total_paise: 0 }]
            ).map((m) => (
              <div key={m.method} className="flex justify-between items-center py-0.5">
                <span className="text-slate-700">
                  {m.method} ({m.count})
                </span>
                <span className="num font-semibold text-slate-900">
                  {formatInr(m.total_paise)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Breakdown */}
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            BREAKDOWN
          </span>
          <div className="mt-1.5 space-y-1 text-[12.5px]">
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">Discount</span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.breakdown?.discount_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">Tax</span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.breakdown?.tax_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">Service charge</span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.breakdown?.service_charge_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">
                Delivery ({shiftSummary?.breakdown?.delivery_count ?? 0})
              </span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.breakdown?.delivery_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">
                Refunds ({shiftSummary?.breakdown?.refunds_count ?? 0})
              </span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.breakdown?.refunds_paise ?? 0)}
              </span>
            </div>
          </div>
        </div>

        {/* Cash Drawer */}
        <div>
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
            CASH DRAWER
          </span>
          <div className="mt-1.5 space-y-1 text-[12.5px]">
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">Opening balance</span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.cash_drawer?.opening_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center py-0.5">
              <span className="text-slate-700">+ Cash sales</span>
              <span className="num font-semibold text-slate-900">
                {formatInr(shiftSummary?.cash_drawer?.cash_sales_paise ?? 0)}
              </span>
            </div>
            <div className="flex justify-between items-center pt-2 text-[13.5px] font-bold border-t border-slate-100">
              <span className="text-slate-900">Expected in drawer</span>
              <span className="num text-emerald-700">
                {formatInr(shiftSummary?.cash_drawer?.expected_paise ?? 0)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Cash movements & denominations collapsible for cashiers who want note details */}
      <div className="my-3 border-t border-slate-100 pt-3">
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer font-medium hover:text-slate-700 select-none">
            Cash Movements &amp; Currency Note Counter
          </summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {[50000, 20000, 10000, 5000, 2000, 1000, 500, 100].map((value) => (
                <label key={value} className="text-[11px] text-muted">
                  ₹{value / 100}
                  <input
                    value={noteCounts[value] ?? ""}
                    onChange={(event) =>
                      setNoteCounts((current) => ({
                        ...current,
                        [value]: event.target.value,
                      }))
                    }
                    inputMode="numeric"
                    aria-label={`Count of ${value / 100} rupee notes`}
                    className="num mt-1 h-8 w-full rounded-[8px] border border-[#eceef3] px-2 text-xs text-ink"
                  />
                </label>
              ))}
            </div>
            <div className="grid grid-cols-[1fr_1fr_auto_auto] gap-2">
              <input
                value={cashRupees}
                onChange={(event) => setCashRupees(event.target.value)}
                inputMode="decimal"
                aria-label="Cash amount in rupees"
                placeholder="Amount ₹"
                className="h-8 rounded-[8px] border border-[#eceef3] px-2.5 text-xs"
              />
              <input
                value={cashReason}
                onChange={(event) => setCashReason(event.target.value)}
                aria-label="Cash reason"
                placeholder="Reason"
                className="h-8 rounded-[8px] border border-[#eceef3] px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={() => onMoveCash("in")}
                className="h-8 cursor-pointer rounded-[8px] border border-[#eceef3] px-2.5 text-xs font-medium"
              >
                Paid in
              </button>
              <button
                type="button"
                onClick={() => onMoveCash("out")}
                className="h-8 cursor-pointer rounded-[8px] border border-[#eceef3] px-2.5 text-xs font-medium"
              >
                Paid out
              </button>
            </div>
          </div>
        </details>
      </div>

      {/* Footer Action Buttons matching Image 3 */}
      <div className="flex items-center justify-between border-t border-slate-100 pt-3.5">
        <button
          type="button"
          onClick={onPrintShiftReport}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs"
        >
          <Printer size={14} />
          <span>Print shift report</span>
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClosePanel}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onCloseShift}
            className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-rose-700 cursor-pointer"
          >
            End shift
          </button>
        </div>
      </div>
    </div>
  );
}

export type PosScaleModalProps = {
  open: boolean;
  onClose: () => void;
  catalog: Item[];
  lines: Record<string, number>;
  setLines: Dispatch<SetStateAction<Record<string, number>>>;
  scaleQuery: string;
  setScaleQuery: (val: string) => void;
  selectedScaleItemId: string;
  setSelectedScaleItemId: (val: string) => void;
  isScaleConnected: boolean;
  scaleStatusText: string;
  scaleSettingsOpen: boolean;
  setScaleSettingsOpen: Dispatch<SetStateAction<boolean>>;
  serialConfig: ScaleSerialConfig;
  onUpdateSerialConfig: (patch: Partial<ScaleSerialConfig>) => void;
  onConnectScale: () => void;
  scaleManual: string;
  setScaleManual: (val: string) => void;
  liveWeightKg: number;
  onPrintScaleLabel: (item: Item, weightKg: number) => void;
  onShowNotice: (msg: string, tone: "ok" | "error") => void;
};

export function PosScaleModal({
  open,
  onClose,
  catalog,
  lines,
  setLines,
  scaleQuery,
  setScaleQuery,
  selectedScaleItemId,
  setSelectedScaleItemId,
  isScaleConnected,
  scaleStatusText,
  scaleSettingsOpen,
  setScaleSettingsOpen,
  serialConfig,
  onUpdateSerialConfig,
  onConnectScale,
  scaleManual,
  setScaleManual,
  liveWeightKg,
  onPrintScaleLabel,
  onShowNotice,
}: PosScaleModalProps) {
  if (!open) return null;

  const scaleItem = catalog.find(
    (item) => item.id === selectedScaleItemId && item.soldBy === "weight",
  );
  const typed = Number(scaleManual);
  const hasManual = scaleManual.trim() !== "" && Number.isFinite(typed) && typed > 0;
  const kg = hasManual ? typed : liveWeightKg;
  const total = scaleItem ? Math.round(scaleItem.paise * kg) : 0;
  const footerKg = Number.isFinite(typed) && typed > 0 ? typed : liveWeightKg;
  const canAct = Boolean(scaleItem && footerKg > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="text-lg font-bold tracking-tight text-slate-900">
              Weighing station
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Select an item, place it on the scale, and print a barcode label to scan at billing.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-600 cursor-pointer"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 py-5 md:grid-cols-[268px_1fr]">
          {/* Left Column: Weighed Item Selector */}
          <div className="flex min-h-0 flex-col">
            <div className="relative">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={scaleQuery}
                onChange={(event) => setScaleQuery(event.target.value)}
                placeholder="Search by name or PLU"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>
            <div className="mt-3 min-h-[260px] max-h-[420px] flex-1 space-y-2 overflow-y-auto pr-1">
              {catalog
                .filter(
                  (item) =>
                    item.soldBy === "weight" &&
                    `${item.name} ${item.plu ?? ""} ${item.sku}`
                      .toLowerCase()
                      .includes(scaleQuery.toLowerCase()),
                )
                .map((item) => {
                  const selected = item.id === selectedScaleItemId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedScaleItemId(item.id)}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-xl border p-2.5 text-left transition cursor-pointer ${
                        selected
                          ? "border-emerald-400 bg-white ring-1 ring-emerald-200"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`grid size-8 shrink-0 place-items-center rounded-lg transition ${
                            selected
                              ? "bg-emerald-600 text-white"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {selected ? <Check size={15} strokeWidth={2.5} /> : <Scale size={15} />}
                        </span>
                        <div className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-slate-900">
                            {item.name}
                          </span>
                          <span className="mt-1 inline-flex rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                            PLU {item.plu || "—"}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="num block text-xs font-bold text-slate-900">
                          ₹{(item.paise / 100).toFixed(2)}
                        </span>
                        <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                          /KG
                        </span>
                      </div>
                    </button>
                  );
                })}
              {catalog.every((item) => item.soldBy !== "weight") ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-3 py-8 text-center text-xs text-slate-400">
                  No weighed items yet. Set <strong>Sold by: Weight (per kg)</strong> on a product to weigh &amp; print labels here.
                </div>
              ) : null}
            </div>
          </div>

          {/* Right Column: Scale Connection, Serial Settings, Live Digital Display & Manual Weight */}
          <div className="flex flex-col space-y-3.5">
            {/* Connection Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 h-9">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    isScaleConnected ? "bg-emerald-500" : "bg-slate-400"
                  }`}
                />
                <span className="truncate text-xs font-medium text-slate-600">
                  {isScaleConnected ? scaleStatusText : "Scale not connected"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setScaleSettingsOpen((v) => !v)}
                title="Scale serial port & unit settings"
                className={`grid size-9 shrink-0 place-items-center rounded-xl border transition cursor-pointer ${
                  scaleSettingsOpen
                    ? "border-indigo-400 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <SlidersHorizontal size={15} />
              </button>
              <button
                type="button"
                onClick={onConnectScale}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-white transition cursor-pointer ${
                  isScaleConnected
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-[#4f46e5] hover:bg-[#4338ca]"
                }`}
              >
                <Plug size={14} />
                <span>{isScaleConnected ? "Disconnect" : "Connect scale"}</span>
              </button>
            </div>

            {/* Expandable Serial Hardware Configuration Panel */}
            {scaleSettingsOpen ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Baud rate
                    <select
                      value={serialConfig.baudRate}
                      onChange={(e) => onUpdateSerialConfig({ baudRate: Number(e.target.value) })}
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
                    >
                      {[2400, 4800, 9600, 19200, 38400, 57600, 115200].map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Parity
                    <select
                      value={serialConfig.parity}
                      onChange={(e) =>
                        onUpdateSerialConfig({ parity: e.target.value as ScaleParity })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
                    >
                      <option value="none">none</option>
                      <option value="even">even</option>
                      <option value="odd">odd</option>
                    </select>
                  </label>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Data bits
                    <select
                      value={serialConfig.dataBits}
                      onChange={(e) =>
                        onUpdateSerialConfig({ dataBits: Number(e.target.value) as 7 | 8 })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
                    >
                      <option value={8}>8</option>
                      <option value={7}>7</option>
                    </select>
                  </label>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Scale unit
                    <select
                      value={serialConfig.scaleUnit}
                      onChange={(e) =>
                        onUpdateSerialConfig({ scaleUnit: e.target.value as ScaleUnitMode })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-900 outline-none focus:border-indigo-500"
                    >
                      <option value="auto">Auto-detect</option>
                      <option value="kg">Kilograms (kg)</option>
                      <option value="g">Grams (g)</option>
                    </select>
                  </label>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Weight request command (optional)
                    <input
                      value={serialConfig.weightRequestCommand}
                      onChange={(e) =>
                        onUpdateSerialConfig({ weightRequestCommand: e.target.value })
                      }
                      placeholder="W\r\n"
                      className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500"
                    />
                  </label>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">
                    Leave empty for scales that stream weight continuously. Use{" "}
                    <code className="font-mono">\r</code> and{" "}
                    <code className="font-mono">\n</code> for line endings. Changes apply the next
                    time you connect.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Dark Digital Scale Display Card */}
            <div className="rounded-2xl bg-[#0f172a] p-5 text-white shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-200">
                  {scaleItem ? scaleItem.name : "Select an item"}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-800/90 px-2.5 py-0.5 text-[10.5px] font-medium text-slate-300">
                  <span
                    className={`size-1.5 rounded-full ${
                      isScaleConnected ? "bg-emerald-400" : "bg-slate-400"
                    }`}
                  />
                  <span>{isScaleConnected ? "Live scale" : "Scale not connected"}</span>
                </span>
              </div>

              <div className="my-5 text-center">
                <div className="font-mono text-[42px] font-bold leading-none tracking-tight text-slate-200">
                  {kg.toFixed(3)}{" "}
                  <span className="text-lg font-medium text-slate-400">kg</span>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">
                  {hasManual
                    ? "Using manual weight override"
                    : "Place the item on the scale"}
                </p>
              </div>

              <div className="flex items-end justify-between border-t border-slate-800 pt-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    RATE / KG
                  </div>
                  <div className="num mt-0.5 text-base font-bold text-white">
                    ₹{scaleItem ? (scaleItem.paise / 100).toFixed(2) : "0.00"}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    TOTAL
                  </div>
                  <div className="num mt-0.5 text-base font-bold text-white">
                    ₹{(total / 100).toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* Manual Weight Input Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-3.5">
              <label className="block text-xs font-semibold text-slate-700">
                Manual weight (kg)
                <div className="mt-1.5 flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50/40 px-3 focus-within:border-indigo-500 focus-within:bg-white">
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    value={scaleManual}
                    onChange={(event) => setScaleManual(event.target.value)}
                    placeholder="0.750"
                    className="num w-full bg-transparent text-sm font-medium text-slate-900 outline-none placeholder:text-slate-400"
                  />
                  <span className="ml-2 shrink-0 text-xs font-medium text-slate-400">kg</span>
                </div>
              </label>
              <p className="mt-1.5 text-[11px] text-slate-400">
                Leave empty to use the scale reading.
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-xl px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-200/70 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={!canAct}
            onClick={() => {
              if (!scaleItem || footerKg <= 0) return;
              if (scaleItem.trackStock !== false) {
                const available = Number(scaleItem.onHand ?? 0);
                const nextTotal = (lines[scaleItem.id] ?? 0) + footerKg;
                if (available <= 0 || nextTotal > available + 0.0001) {
                  onShowNotice(`Only ${available} kg available for "${scaleItem.name}".`, "error");
                  return;
                }
              }
              setLines((prev) => ({
                ...prev,
                [scaleItem.id]: Number(((prev[scaleItem.id] ?? 0) + footerKg).toFixed(3)),
              }));
              onShowNotice(`Added ${footerKg.toFixed(3)} kg of ${scaleItem.name}`, "ok");
              onClose();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            <ShoppingCart size={13.5} />
            <span>Add to ticket</span>
          </button>
          <button
            type="button"
            disabled={!canAct}
            onClick={() => {
              if (scaleItem && footerKg > 0) onPrintScaleLabel(scaleItem, footerKg);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#4f46e5] px-4 text-xs font-semibold text-white transition hover:bg-[#4338ca] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            <Printer size={13.5} />
            <span>Print label</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export type PosWeightPadModalProps = {
  weightItem: Item | null;
  weightInput: string;
  setWeightInput: Dispatch<SetStateAction<string>>;
  weightUnit: "kg" | "g";
  setWeightUnit: (unit: "kg" | "g") => void;
  isScaleConnected: boolean;
  liveWeightKg: number;
  onClose: () => void;
  onCommitWeight: () => void;
};

export function PosWeightPadModal({
  weightItem,
  weightInput,
  setWeightInput,
  weightUnit,
  setWeightUnit,
  isScaleConnected,
  liveWeightKg,
  onClose,
  onCommitWeight,
}: PosWeightPadModalProps) {
  if (!weightItem) return null;

  const computedKg = Number(
    weightUnit === "g" ? Number(weightInput) / 1000 : weightInput || 0,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{weightItem.name}</h2>
            <p className="text-[12px] text-slate-500">
              Enter the weight. Rate is ₹{(weightItem.paise / 100).toFixed(2)} per kg.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Weight
            </p>
            <p className="text-2xl font-semibold text-slate-900">
              {weightInput} <span className="text-sm text-slate-500">{weightUnit}</span>
            </p>
          </div>
          <div className="flex rounded-lg bg-slate-900 p-0.5 text-xs font-semibold text-white">
            <button
              type="button"
              onClick={() => setWeightUnit("kg")}
              className={`rounded-md px-2 py-1 ${weightUnit === "kg" ? "bg-white text-slate-900" : ""}`}
            >
              kg
            </button>
            <button
              type="button"
              onClick={() => setWeightUnit("g")}
              className={`rounded-md px-2 py-1 ${weightUnit === "g" ? "bg-white text-slate-900" : ""}`}
            >
              g
            </button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() =>
                setWeightInput((current) => {
                  if (key === "back") return current.length > 1 ? current.slice(0, -1) : "0";
                  if (key === "." && current.includes(".")) return current;
                  if (current === "0" && key !== ".") return key;
                  return `${current}${key}`.slice(0, 8);
                })
              }
              className="h-11 rounded-xl border border-slate-200 text-lg font-semibold text-slate-800"
            >
              {key === "back" ? "⌫" : key}
            </button>
          ))}
        </div>
        {isScaleConnected ? (
          <button
            type="button"
            onClick={() => setWeightInput(liveWeightKg.toFixed(3))}
            className="mt-2 h-9 w-full rounded-xl bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Use scale reading {liveWeightKg.toFixed(3)} kg
          </button>
        ) : null}
        <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-900 px-3 py-2 text-white">
          <span className="text-xs">
            {computedKg.toFixed(3)} kg × ₹{(weightItem.paise / 100).toFixed(2)}
          </span>
          <span className="text-lg font-semibold">
            ₹{((weightItem.paise * computedKg) / 100).toFixed(2)}
          </span>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg px-3 text-xs font-semibold text-slate-600"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onCommitWeight}
            className="h-9 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white"
          >
            Add to ticket
          </button>
        </div>
      </div>
    </div>
  );
}

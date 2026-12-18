"use client";

import { formatInr } from "@selfx/types";
import { Minus, Moon, Plus, Printer, Sun, Volume2, X } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { saveWeighingScaleConfig, type WeighingScaleConfig } from "../lib/weighing-scale";
import { playPosSound } from "./pos-helpers";
import {
  defaultPosSettings,
  POS_SETTINGS_KEY,
  type Item,
  type LastCreditNote,
  type PosSettings,
  type ReturnSale,
  type SoundTone,
} from "./pos-types";

export type PosReturnPanelProps = {
  returnNumber: string;
  setReturnNumber: (val: string) => void;
  lastCreditNote: LastCreditNote | null;
  returnSale: ReturnSale | null;
  exchangeReturnQtys: Record<string, number>;
  setExchangeReturnQtys: Dispatch<SetStateAction<Record<string, number>>>;
  entries: Item[];
  count: number;
  total: number;
  onFindInvoice: () => void;
  onPrintCreditNote: (cn: LastCreditNote) => void;
  onReturnLine: (lineId: string) => void;
  onExchangeBill: () => void;
  onClosePanel: () => void;
};

export function PosReturnPanel({
  returnNumber,
  setReturnNumber,
  lastCreditNote,
  returnSale,
  exchangeReturnQtys,
  setExchangeReturnQtys,
  entries,
  count,
  total,
  onFindInvoice,
  onPrintCreditNote,
  onReturnLine,
  onExchangeBill,
  onClosePanel,
}: PosReturnPanelProps) {
  return (
    <div className="p-6">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Exchange &amp; Return Management
          </h2>
          <p className="text-xs text-slate-500">
            Auto-issue official GST Credit Notes or apply exchange value to active counter cart.
          </p>
        </div>
        <button
          type="button"
          onClick={onClosePanel}
          className="text-xs text-slate-400 hover:text-slate-800 cursor-pointer"
        >
          Close
        </button>
      </div>

      <div className="mt-4 flex gap-2">
        <input
          value={returnNumber}
          onChange={(event) => setReturnNumber(event.target.value)}
          placeholder="Enter Invoice / Bill # (e.g. INV-000142)"
          className="h-10 flex-1 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-900 outline-none focus:border-indigo-500"
        />
        <button
          type="button"
          onClick={onFindInvoice}
          className="h-10 cursor-pointer rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
        >
          Lookup Bill
        </button>
      </div>

      {lastCreditNote ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs">
          <div>
            <p className="font-semibold text-emerald-900">
              Credit Note {lastCreditNote.creditNoteNumber} issued
            </p>
            <p className="text-[11px] text-emerald-700">
              {lastCreditNote.qty}× {lastCreditNote.itemName} (Bill {lastCreditNote.originalInvoice})
            </p>
          </div>
          <button
            type="button"
            onClick={() => onPrintCreditNote(lastCreditNote)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Printer size={12} />
            Print Credit Note
          </button>
        </div>
      ) : null}

      {returnSale ? (
        (() => {
          const returnedCreditPaise = returnSale.lines.reduce((sum, line) => {
            const soldQty = Math.max(0, Number(line.qty) || 0);
            const selQty = Math.min(soldQty, Math.max(0, exchangeReturnQtys[line.id] ?? soldQty));
            const unitPaise =
              line.unit_price_paise ??
              (line.line_total_paise != null && soldQty > 0
                ? Math.round(line.line_total_paise / soldQty)
                : 0);
            return sum + Math.round(unitPaise * selQty);
          }, 0);
          const totalSelectedReturnQty = returnSale.lines.reduce((sum, line) => {
            const soldQty = Math.max(0, Number(line.qty) || 0);
            return sum + Math.min(soldQty, Math.max(0, exchangeReturnQtys[line.id] ?? soldQty));
          }, 0);
          const exchangeNetDiffPaise = total - returnedCreditPaise;

          return (
            <div className="mt-4 space-y-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-700">
                  Original Invoice: <strong className="text-slate-900">{returnNumber}</strong>
                </p>
                <p className="text-[11px] text-slate-500">
                  Adjust return quantity per line (0 to skip a line) for credit notes or active cart
                  exchange:
                </p>
              </div>

              <div className="space-y-2 max-h-60 overflow-y-auto">
                {returnSale.lines.map((line) => {
                  const maxQty = Math.max(0, Number(line.qty) || 0);
                  const selQty = Math.min(
                    maxQty,
                    Math.max(0, exchangeReturnQtys[line.id] ?? maxQty),
                  );
                  const unitPaise =
                    line.unit_price_paise ??
                    (line.line_total_paise != null && maxQty > 0
                      ? Math.round(line.line_total_paise / maxQty)
                      : 0);
                  const lineCreditPaise = Math.round(unitPaise * selQty);
                  return (
                    <div
                      key={line.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5 hover:bg-slate-50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 truncate">{line.name}</p>
                        <p className="text-[11px] text-slate-500">
                          Sold Qty: {maxQty}
                          {unitPaise > 0 ? ` · ${formatInr(unitPaise)}/unit` : ""}
                          {selQty > 0 && lineCreditPaise > 0
                            ? ` · Return credit ${formatInr(lineCreditPaise)}`
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1 py-0.5">
                          <button
                            type="button"
                            aria-label={`Decrease return qty for ${line.name}`}
                            disabled={selQty <= 0}
                            onClick={() =>
                              setExchangeReturnQtys((prev) => ({
                                ...prev,
                                [line.id]: Math.max(0, Number((selQty - 1).toFixed(3))),
                              }))
                            }
                            className="grid size-6 place-items-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={maxQty}
                            step="any"
                            aria-label={`Return quantity for ${line.name}`}
                            value={selQty}
                            onChange={(e) => {
                              const parsed = Number(e.target.value);
                              const clamped = Number.isNaN(parsed)
                                ? 0
                                : Math.min(maxQty, Math.max(0, parsed));
                              setExchangeReturnQtys((prev) => ({ ...prev, [line.id]: clamped }));
                            }}
                            className="num w-12 text-center text-xs font-semibold text-slate-900 outline-none"
                          />
                          <button
                            type="button"
                            aria-label={`Increase return qty for ${line.name}`}
                            disabled={selQty >= maxQty}
                            onClick={() =>
                              setExchangeReturnQtys((prev) => ({
                                ...prev,
                                [line.id]: Math.min(maxQty, Number((selQty + 1).toFixed(3))),
                              }))
                            }
                            className="grid size-6 place-items-center rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={selQty <= 0}
                          onClick={() => onReturnLine(line.id)}
                          className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 cursor-pointer"
                        >
                          Issue Credit Note
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {entries.length > 0 ? (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 rounded-md bg-white/85 px-2.5 py-2 text-[11px] border border-indigo-100">
                    <div>
                      <p className="text-slate-500">Replacement ({count})</p>
                      <p className="num font-bold text-slate-900">{formatInr(total)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Returned Credit</p>
                      <p className="num font-bold text-emerald-700">
                        -{formatInr(returnedCreditPaise)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">
                        {exchangeNetDiffPaise >= 0 ? "Net Payable" : "Net Refund"}
                      </p>
                      <p
                        className={`num font-bold ${
                          exchangeNetDiffPaise >= 0 ? "text-indigo-700" : "text-rose-700"
                        }`}
                      >
                        {formatInr(Math.abs(exchangeNetDiffPaise))}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-indigo-950">Active Cart Exchange</p>
                      <p className="text-[11px] text-indigo-700">
                        Offset selected return quantities against current items in cart
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={totalSelectedReturnQty <= 0}
                      onClick={onExchangeBill}
                      className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                    >
                      Execute Exchange
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })()
      ) : (
        <div className="mt-6 text-center py-6 text-xs text-slate-400">
          Enter an invoice number above to inspect purchase lines and initiate a return or exchange.
        </div>
      )}
    </div>
  );
}

export type PosSettingsPanelProps = {
  settings: PosSettings;
  setSettings: Dispatch<SetStateAction<PosSettings>>;
  updateSettings: (patch: Partial<PosSettings>) => void;
  scaleConfig: WeighingScaleConfig;
  setScaleConfig: Dispatch<SetStateAction<WeighingScaleConfig>>;
  setPayMethod: (method: PosSettings["defaultPayMethod"]) => void;
  isDark: boolean;
  onClosePanel: () => void;
};

export function PosSettingsPanel({
  settings,
  setSettings,
  updateSettings,
  scaleConfig,
  setScaleConfig,
  setPayMethod,
  isDark,
  onClosePanel,
}: PosSettingsPanelProps) {
  return (
    <div>
      <div className="flex items-center justify-between border-b border-[#eceef3] bg-[#f8f7ff] px-6 py-4">
        <div>
          <h2 className="text-lg font-semibold text-ink">POS Counter Settings</h2>
          <p className="text-xs text-muted">
            Configure sound on tap, stock rules, receipt layout, and counter display.
          </p>
        </div>
        <button
          type="button"
          onClick={onClosePanel}
          className="grid size-8 cursor-pointer place-items-center rounded-full border border-[#eceef3] bg-white text-muted hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>

      <div className="space-y-6 p-6">
        {/* Appearance Theme Switcher Section */}
        <section
          className={`rounded-[12px] border p-4 ${
            isDark ? "border-slate-800 bg-slate-900" : "border-slate-200 bg-white"
          }`}
        >
          <h3
            className={`text-sm font-semibold mb-1 ${
              isDark ? "text-slate-100" : "text-slate-900"
            }`}
          >
            POS Appearance Theme
          </h3>
          <p className="text-xs text-slate-500 mb-3.5">
            Switch between crisp Light Theme (default) and high-contrast Dark Theme for retail and
            night counters.
          </p>
          <div className="grid grid-cols-2 gap-3 max-w-md">
            <button
              type="button"
              onClick={() => updateSettings({ themeMode: "light" })}
              className={`flex items-center gap-3 p-3 rounded-xl border text-left transition cursor-pointer ${
                settings.themeMode !== "dark"
                  ? "border-indigo-600 bg-indigo-50/70 text-indigo-900 ring-2 ring-indigo-500/20 shadow-2xs"
                  : isDark
                    ? "border-slate-800 bg-slate-800/40 text-slate-400 hover:border-slate-700"
                    : "border-slate-200 hover:border-slate-300 text-slate-700"
              }`}
            >
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-600">
                <Sun size={18} />
              </div>
              <div>
                <div className="text-xs font-bold">Light Theme</div>
                <div className="text-[10.5px] text-slate-500">Default bright counter view</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => updateSettings({ themeMode: "dark" })}
              className={`flex items-center gap-3 p-3 rounded-xl border text-left transition cursor-pointer ${
                settings.themeMode === "dark"
                  ? "border-indigo-500 bg-slate-800 text-white ring-2 ring-indigo-500/40 shadow-2xs"
                  : "border-slate-200 hover:border-slate-300 text-slate-700"
              }`}
            >
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-indigo-950 text-indigo-300">
                <Moon size={18} />
              </div>
              <div>
                <div className="text-xs font-bold">Dark Theme</div>
                <div className="text-[10.5px] text-slate-400">Low-glare dark counter</div>
              </div>
            </button>
          </div>
        </section>

        {/* Sound & Audio Section */}
        <section className="rounded-[12px] border border-[#e6e4f5] bg-[#faf9ff] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Volume2 size={16} className="text-accent" />
                Sound on Product Tap
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                Play an instant audio feedback tone whenever products or buttons are tapped.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => playPosSound(settings.soundTone, settings.soundVolume)}
                className="h-8 cursor-pointer rounded-[8px] border border-accent/30 bg-white px-3 text-xs font-semibold text-accent hover:bg-[#efeefe]"
              >
                Test Sound
              </button>
              <input
                type="checkbox"
                checked={settings.tapSound}
                onChange={() => {
                  const nextVal = !settings.tapSound;
                  updateSettings({ tapSound: nextVal });
                  if (nextVal) playPosSound(settings.soundTone, settings.soundVolume);
                }}
                className="size-4 accent-accent"
              />
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-muted">
              Sound Tone Profile
              <select
                value={settings.soundTone}
                onChange={(e) => {
                  const tone = e.target.value as SoundTone;
                  updateSettings({ soundTone: tone });
                  playPosSound(tone, settings.soundVolume);
                }}
                className="mt-1 h-9 w-full rounded-[8px] border border-[#eceef3] bg-white px-3 text-sm text-ink"
              >
                <option value="beep">Classic POS Beep</option>
                <option value="click">Crisp Mechanical Click</option>
                <option value="chime">Soft Dual Chime</option>
                <option value="pop">Modern Pop</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-muted">
              Sound Volume ({Math.round(settings.soundVolume * 100)}%)
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.1}
                value={settings.soundVolume}
                onChange={(e) => {
                  const vol = Number(e.target.value);
                  updateSettings({ soundVolume: vol });
                  playPosSound(settings.soundTone, vol);
                }}
                className="mt-2.5 w-full accent-accent"
              />
            </label>
          </div>
        </section>

        {/* Toggle switches grid */}
        <div>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
            Counter &amp; Billing Options
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                [
                  "tapCardToAdd",
                  "Tap anywhere on product card",
                  "Tap the entire product card to add to cart immediately.",
                ],
                [
                  "holdSales",
                  "Hold / Draft sales",
                  "Park a bill and recall it later from Drafts.",
                ],
                [
                  "points",
                  "Customer loyalty points",
                  "Show loyalty points redemption box in the cart.",
                ],
                [
                  "enableDiscount",
                  "Cart discount & reason",
                  "Allow applying bill discounts directly on the counter.",
                ],
                [
                  "enableKhata",
                  "Khata / Credit billing",
                  "Allow putting counter bills on customer khata account.",
                ],
                [
                  "quickAdd",
                  "Quick add customer",
                  "Create a new customer directly inside the POS customer dialog.",
                ],
                [
                  "showImages",
                  "Show product images",
                  "Display product photos on the POS product grid.",
                ],
                [
                  "showStock",
                  "Show stock quantity",
                  "Display current on-hand stock badge on product cards.",
                ],
                [
                  "showSku",
                  "Show product SKU code",
                  "Display barcode / SKU number under product title.",
                ],
                [
                  "showCategories",
                  "Show category filter",
                  "Display category filter dropdown in the POS top bar.",
                ],
                [
                  "showBrands",
                  "Show brand filter",
                  "Display brand filter dropdown in the POS top bar.",
                ],
              ] as const
            ).map(([key, title, detail]) => (
              <label
                key={key}
                className="flex cursor-pointer items-start justify-between gap-3 rounded-[10px] border border-[#eceef3] bg-white p-3 text-sm transition-colors hover:border-accent/40"
              >
                <span>
                  <span className="font-medium text-ink">{title}</span>
                  <span className="mt-0.5 block text-[12px] text-muted">{detail}</span>
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[key])}
                  onChange={() => updateSettings({ [key]: !settings[key] })}
                  className="mt-0.5 size-4 accent-accent"
                />
              </label>
            ))}
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-[10px] border border-[#eceef3] bg-white p-3 text-sm transition-colors hover:border-accent/40 sm:col-span-2">
              <span>
                <span className="font-medium text-ink">Enable weighing scale &amp; labels</span>
                <span className="mt-0.5 block text-[12px] text-muted">
                  Shows the Weighing Station button in POS and decodes external Essae / TVS
                  variable-weight scale barcodes.{" "}
                  <a
                    href="/settings?tab=pos"
                    className="font-semibold text-[#ea580c] hover:underline"
                  >
                    Configure barcode format →
                  </a>
                </span>
              </span>
              <input
                type="checkbox"
                checked={scaleConfig.enabled}
                onChange={() => {
                  const nextScale = { ...scaleConfig, enabled: !scaleConfig.enabled };
                  setScaleConfig(nextScale);
                  saveWeighingScaleConfig(nextScale);
                  updateSettings({ weighingScale: nextScale });
                }}
                className="mt-0.5 size-4 accent-accent"
              />
            </label>
          </div>
        </div>

        {/* Layout Configuration */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs font-medium text-muted">
            Cart Layout Position
            <select
              value={settings.cartPosition ?? "right"}
              onChange={(e) => updateSettings({ cartPosition: e.target.value as "right" | "left" })}
              className="mt-1 h-10 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink"
            >
              <option value="right">Right Side (Default)</option>
              <option value="left">Left Side</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Default Payment Method
            <select
              value={settings.defaultPayMethod}
              onChange={(e) => {
                const method = e.target.value as PosSettings["defaultPayMethod"];
                updateSettings({ defaultPayMethod: method });
                setPayMethod(method);
              }}
              className="mt-1 h-10 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink"
            >
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="khata">Khata</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Product Grid Columns
            <select
              value={settings.gridColumns}
              onChange={(e) =>
                updateSettings({ gridColumns: Number(e.target.value) as 3 | 4 | 5 })
              }
              className="mt-1 h-10 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink"
            >
              <option value={3}>3 Columns (Large cards)</option>
              <option value={4}>4 Columns (Standard)</option>
              <option value={5}>5 Columns (Compact)</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-muted">
            Items Per Page
            <input
              type="number"
              min={4}
              max={10000}
              value={settings.pageSize}
              onChange={(event) => updateSettings({ pageSize: Number(event.target.value) || 12 })}
              className="num mt-1 h-10 w-full rounded-[8px] border border-line bg-surface px-3 text-sm text-ink"
            />
          </label>
        </div>

        {/* Consolidated Receipt & Printer Setup Link */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/25 bg-accent-soft/40 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink">
              <Printer size={16} />
            </span>
            <div>
              <p className="text-[13px] font-semibold text-ink">
                Receipt layout, paper width &amp; auto-print rules
              </p>
              <p className="text-[11.5px] text-muted">
                Configure 58mm/80mm templates, GST breakup, store logo, and lifecycle slips in one
                place.
              </p>
            </div>
          </div>
          <a
            href="/printer-setup"
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-xs font-semibold text-accent-ink transition hover:opacity-95"
          >
            Receipt &amp; Printer Setup &rarr;
          </a>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#eceef3] pt-4">
          <button
            type="button"
            onClick={() => {
              setSettings(defaultPosSettings);
              localStorage.setItem(POS_SETTINGS_KEY, JSON.stringify(defaultPosSettings));
            }}
            className="h-10 cursor-pointer rounded-[8px] border border-[#eceef3] px-4 text-sm text-muted hover:text-ink"
          >
            Reset to Defaults
          </button>
          <button
            type="button"
            onClick={onClosePanel}
            className="h-10 cursor-pointer rounded-[8px] bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Loader2,
  ShoppingBag,
} from "lucide-react";
import { type CartQuoteLine, type ThemePalette } from "../../lib/storefront-client";
import type { LiveDeliverySlotOption } from "./storefront-cart-view";

interface DaySlotBucket {
  iso: string;
  title: string;
  dateShort: string;
  slots: LiveDeliverySlotOption[];
  availableCount: number;
  closedForDate: boolean;
  closedReason?: string | null;
}

interface StorefrontSchedulePanelProps {
  mode: "drawer" | "full_page";
  palette: ThemePalette;
  storeSlug: string;
  etaLabel: string;
  items: CartQuoteLine[];
  totalItemCount: number;
  initialDate: string;
  initialSlotId: string | null;
  fallbackSlots: LiveDeliverySlotOption[];
  onBack: () => void;
  onConfirm: (selection: {
    mode: "instant" | "schedule";
    date: string;
    slot: LiveDeliverySlotOption | null;
  }) => void;
}

function formatTimeRangeShort(start: string, end: string): string {
  const toPart = (raw: string) => {
    const [hh, mm] = (raw || "00:00").split(":").map((x) => parseInt(x, 10) || 0);
    const period = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return { h12, mm, period };
  };
  const s = toPart(start);
  const e = toPart(end);
  const sStr = s.mm === 0 ? `${s.h12}` : `${s.h12}:${String(s.mm).padStart(2, "0")}`;
  const eStr = e.mm === 0 ? `${e.h12}` : `${e.h12}:${String(e.mm).padStart(2, "0")}`;
  if (s.period === e.period) {
    return `${sStr} – ${eStr} ${e.period}`;
  }
  return `${sStr} ${s.period} – ${eStr} ${e.period}`;
}

function slotPeriodGroup(start: string): { key: string; label: string; order: number } {
  const hh = parseInt((start || "0").split(":")[0] || "0", 10);
  if (hh < 12) return { key: "morning", label: "MORNING", order: 1 };
  if (hh < 17) return { key: "afternoon", label: "AFTERNOON", order: 2 };
  if (hh < 21) return { key: "evening", label: "EVENING", order: 3 };
  return { key: "night", label: "LATE EVENING", order: 4 };
}

function buildNextDays(count = 4): { iso: string; title: string; dateShort: string }[] {
  const out: { iso: string; title: string; dateShort: string }[] = [];
  const now = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() + i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const iso = `${yyyy}-${mm}-${dd}`;
    const dateShort = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    const title =
      i === 0
        ? "Today"
        : i === 1
          ? "Tomorrow"
          : d.toLocaleDateString("en-IN", { weekday: "short" });
    out.push({ iso, title, dateShort });
  }
  return out;
}

/**
 * In-Cart Schedule Delivery View rendered seamlessly inside the active Cart Panel
 * (Drawer OR Full-Page), displaying scheduled delivery time slots only.
 */
export function StorefrontSchedulePanel({
  mode,
  palette,
  storeSlug,
  items,
  totalItemCount,
  initialDate,
  initialSlotId,
  fallbackSlots,
  onBack,
  onConfirm,
}: StorefrontSchedulePanelProps) {
  const daySpecs = useMemo(() => buildNextDays(4), []);
  const [activeDate, setActiveDate] = useState<string>(initialDate || daySpecs[0]?.iso || "");
  const [pickedSlot, setPickedSlot] = useState<LiveDeliverySlotOption | null>(null);
  const [shipmentExpanded, setShipmentExpanded] = useState(true);
  const [itemsPreviewOpen, setItemsPreviewOpen] = useState(false);
  const [loadingDays, setLoadingDays] = useState(false);
  const [buckets, setBuckets] = useState<Record<string, DaySlotBucket>>({});

  useEffect(() => {
    setActiveDate(initialDate || daySpecs[0]?.iso || "");
    setItemsPreviewOpen(false);
    setShipmentExpanded(true);

    if (!storeSlug) {
      const firstIso = initialDate || daySpecs[0]?.iso || "";
      const firstSpec = daySpecs.find((d) => d.iso === firstIso) || daySpecs[0]!;
      const avail = fallbackSlots.filter((s) => s.available);
      setBuckets({
        [firstIso]: {
          iso: firstIso,
          title: firstSpec.title,
          dateShort: firstSpec.dateShort,
          slots: fallbackSlots,
          availableCount: avail.length,
          closedForDate: false,
        },
      });
      const existing = fallbackSlots.find((s) => s.id === initialSlotId) || avail[0] || null;
      setPickedSlot(existing);
      return;
    }

    let cancelled = false;
    setLoadingDays(true);
    void Promise.all(
      daySpecs.map(async (day) => {
        try {
          const res = await fetch(
            `/api/v1/public/stores/${encodeURIComponent(storeSlug)}/delivery-slots?date=${encodeURIComponent(day.iso)}&fulfillment=delivery`,
            { headers: { Accept: "application/json" } },
          );
          if (!res.ok) {
            return {
              iso: day.iso,
              title: day.title,
              dateShort: day.dateShort,
              slots: [] as LiveDeliverySlotOption[],
              availableCount: 0,
              closedForDate: false,
            };
          }
          const body = await res.json();
          const slots: LiveDeliverySlotOption[] = Array.isArray(body?.data?.slots)
            ? body.data.slots.map((s: any) => ({
                id: String(s.id),
                label: String(s.label),
                start_time: String(s.start_time),
                end_time: String(s.end_time),
                date: String(s.date || day.iso),
                remaining_capacity: Number(s.remaining_capacity ?? 0),
                available: Boolean(s.available),
                is_full: Boolean(s.is_full),
                is_cutoff_passed: Boolean(s.is_cutoff_passed),
              }))
            : [];
          return {
            iso: day.iso,
            title: day.title,
            dateShort: day.dateShort,
            slots,
            availableCount: slots.filter((s) => s.available).length,
            closedForDate: Boolean(body?.data?.closed_for_date),
            closedReason: body?.data?.closed_reason || null,
          };
        } catch {
          return {
            iso: day.iso,
            title: day.title,
            dateShort: day.dateShort,
            slots: [] as LiveDeliverySlotOption[],
            availableCount: 0,
            closedForDate: false,
          };
        }
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const map: Record<string, DaySlotBucket> = {};
        for (const r of results) map[r.iso] = r;
        setBuckets(map);

        if (initialSlotId) {
          for (const r of results) {
            const found = r.slots.find((s) => s.id === initialSlotId);
            if (found) {
              setActiveDate(r.iso);
              setPickedSlot(found);
              return;
            }
          }
        }
        const preferred =
          map[initialDate] && map[initialDate].availableCount > 0
            ? map[initialDate]
            : results.find((r) => r.availableCount > 0) || results[0];
        if (preferred) {
          setActiveDate(preferred.iso);
          setPickedSlot(preferred.slots.find((s) => s.available) || null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDays(false);
      });

    return () => {
      cancelled = true;
    };
  }, [storeSlug, initialDate, initialSlotId, daySpecs, fallbackSlots]);

  const currentBucket = buckets[activeDate] || null;
  const activeSlots = currentBucket?.slots ?? [];
  const groupedSlots = (() => {
    const groups = new Map<string, { label: string; order: number; items: LiveDeliverySlotOption[] }>();
    const isToday = activeDate === daySpecs[0]?.iso;
    for (const slot of activeSlots) {
      const grp =
        isToday && activeSlots.length <= 4
          ? { key: "earliest", label: "EARLIEST", order: 0 }
          : slotPeriodGroup(slot.start_time);
      const existing = groups.get(grp.key);
      if (existing) {
        existing.items.push(slot);
      } else {
        groups.set(grp.key, { label: grp.label, order: grp.order, items: [slot] });
      }
    }
    return Array.from(groups.values()).sort((a, b) => a.order - b.order);
  })();

  const previewThumbs = items.slice(0, 4);
  const canConfirm = pickedSlot !== null && pickedSlot.available;
  const wrapClass = mode === "full_page" ? "mx-auto w-full max-w-2xl" : "w-full";

  return (
    <div className="flex h-full flex-col sf-sheet-in" style={{ backgroundColor: palette.canvas, color: palette.text }}>
      {/* Top In-Panel Header */}
      <div
        className="shrink-0 border-b px-4 py-3.5"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className={`flex items-center justify-between gap-3 ${wrapClass}`}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to cart"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
              style={{ backgroundColor: palette.surfaceAlt, color: palette.text }}
            >
              <ArrowLeft className="size-4.5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-[16px] font-extrabold leading-tight tracking-tight" style={{ color: palette.text }}>
                Schedule your order
              </h2>
              <p className="text-[12px] font-medium" style={{ color: palette.muted }}>
                1 shipment · {totalItemCount} {totalItemCount === 1 ? "item" : "items"}
              </p>
            </div>
          </div>

          {initialSlotId ? (
            <button
              type="button"
              onClick={() => {
                onConfirm({ mode: "instant", date: activeDate, slot: null });
                onBack();
              }}
              className="shrink-0 rounded-lg px-2.5 py-1.5 text-[11.5px] font-bold transition hover:opacity-85 cursor-pointer"
              style={{ backgroundColor: palette.surfaceAlt, color: palette.muted }}
            >
              Clear slot
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className={`space-y-4 ${wrapClass}`}>
          {/* Polished Hero Banner */}
          <div
            className="flex items-center gap-3.5 rounded-2xl border px-4 py-4"
            style={{
              backgroundColor: palette.primarySoft,
              borderColor: `color-mix(in srgb, ${palette.primary} 24%, ${palette.border})`,
            }}
          >
            <div
              className="flex size-12 shrink-0 items-center justify-center rounded-2xl shadow-sm"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              <CalendarDays className="size-6" />
            </div>
            <div className="min-w-0">
              <div className="text-[17px] font-extrabold tracking-tight leading-snug" style={{ color: palette.primary }}>
                Choose a time slot
              </div>
              <p className="mt-0.5 text-[12px] font-medium" style={{ color: palette.muted }}>
                Pick a preferred date &amp; delivery window for your order
              </p>
            </div>
          </div>

          {/* Shipment & Time Slots Card (Time Slots Only) */}
          <div
            className="overflow-hidden rounded-2xl border shadow-2xs"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            {/* Shipment Summary Header */}
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="grid size-12 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-xl border p-0.5"
                  style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt }}
                >
                  {previewThumbs.length === 0 ? (
                    <div className="col-span-2 row-span-2 flex items-center justify-center">
                      <ShoppingBag className="size-5 opacity-40" />
                    </div>
                  ) : previewThumbs.length === 1 ? (
                    <div
                      className="col-span-2 row-span-2 flex items-center justify-center overflow-hidden rounded-lg"
                      style={{ backgroundColor: palette.surface }}
                    >
                      {previewThumbs[0]!.image_url ? (
                        <img src={previewThumbs[0]!.image_url} alt={previewThumbs[0]!.name} className="size-full object-cover" />
                      ) : (
                        <ShoppingBag className="size-4 opacity-35" />
                      )}
                    </div>
                  ) : (
                    previewThumbs.map((it) => (
                      <div
                        key={it.store_item_id}
                        className="flex items-center justify-center overflow-hidden rounded-[5px]"
                        style={{ backgroundColor: palette.surface }}
                      >
                        {it.image_url ? (
                          <img src={it.image_url} alt={it.name} className="size-full object-cover" />
                        ) : (
                          <ShoppingBag className="size-3 opacity-35" />
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[14.5px] font-extrabold" style={{ color: palette.text }}>
                      Shipment
                    </span>
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10.5px] font-bold"
                      style={{ backgroundColor: palette.surfaceAlt, color: palette.muted }}
                    >
                      1 of 1
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[12px]">
                    <span style={{ color: palette.muted }}>
                      {totalItemCount} {totalItemCount === 1 ? "Item" : "Items"}
                    </span>
                    <span style={{ color: palette.border }}>|</span>
                    <button
                      type="button"
                      onClick={() => setItemsPreviewOpen((v) => !v)}
                      className="font-bold hover:underline cursor-pointer"
                      style={{ color: palette.primary }}
                    >
                      {itemsPreviewOpen ? "Hide items" : "View items"}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShipmentExpanded((v) => !v)}
                aria-label="Toggle time slots"
                className="flex size-8 items-center justify-center rounded-lg transition hover:opacity-80 cursor-pointer"
                style={{ color: palette.muted }}
              >
                {shipmentExpanded ? <ChevronUp className="size-4.5" /> : <ChevronDown className="size-4.5" />}
              </button>
            </div>

            {/* Expandable Mini Items List */}
            {itemsPreviewOpen && items.length > 0 ? (
              <div
                className="mx-4 mb-3 space-y-2 rounded-xl border p-3"
                style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt }}
              >
                {items.map((it) => (
                  <div key={it.store_item_id} className="flex items-center justify-between gap-2.5 text-[12px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className="size-7 shrink-0 overflow-hidden rounded-lg border"
                        style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                      >
                        {it.image_url ? (
                          <img src={it.image_url} alt={it.name} className="size-full object-cover" />
                        ) : (
                          <ShoppingBag className="m-auto size-3.5 opacity-40" />
                        )}
                      </div>
                      <span className="truncate font-semibold" style={{ color: palette.text }}>
                        {it.name}
                      </span>
                    </div>
                    <span
                      className="shrink-0 rounded-md px-1.5 py-0.5 font-bold tabular-nums"
                      style={{ backgroundColor: palette.surface, color: palette.muted }}
                    >
                      × {it.qty}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {shipmentExpanded ? (
              <div className="border-t px-4 pb-4 pt-3 space-y-4" style={{ borderColor: palette.border }}>
                {/* Clean 4-Column Date Tabs */}
                <div
                  className="grid grid-cols-4 border-b"
                  style={{ borderColor: palette.border }}
                >
                  {daySpecs.map((day) => {
                    const bucket = buckets[day.iso];
                    const isActive = activeDate === day.iso;
                    const countText =
                      loadingDays && !bucket
                        ? "…"
                        : bucket?.closedForDate
                          ? "Closed"
                          : `${bucket?.availableCount ?? 0} ${(bucket?.availableCount ?? 0) === 1 ? "slot" : "slots"}`;
                    return (
                      <button
                        key={day.iso}
                        type="button"
                        onClick={() => {
                          setActiveDate(day.iso);
                          const nextAvail = buckets[day.iso]?.slots.find((s) => s.available) || null;
                          setPickedSlot(nextAvail);
                        }}
                        className="relative flex flex-col items-center px-1 pb-2.5 pt-1 text-center transition cursor-pointer"
                      >
                        <span
                          className="text-[12.5px] font-extrabold leading-tight"
                          style={{ color: isActive ? palette.primary : palette.text }}
                        >
                          {day.title}
                        </span>
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: isActive ? palette.primary : palette.muted }}
                        >
                          {day.dateShort}
                        </span>
                        <span
                          className="mt-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold"
                          style={{
                            backgroundColor: isActive ? palette.primarySoft : palette.surfaceAlt,
                            color: isActive ? palette.primary : palette.muted,
                          }}
                        >
                          {countText}
                        </span>
                        {isActive ? (
                          <span
                            className="absolute inset-x-1.5 bottom-0 h-[2.5px] rounded-full"
                            style={{ backgroundColor: palette.primary }}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {/* Time-of-Day Slot Groups */}
                {loadingDays ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-[13px]" style={{ color: palette.muted }}>
                    <Loader2 className="size-4 animate-spin" style={{ color: palette.primary }} />
                    <span>Checking live slot availability…</span>
                  </div>
                ) : currentBucket?.closedForDate ? (
                  <div
                    className="rounded-xl border border-dashed px-4 py-6 text-center text-[12.5px]"
                    style={{ borderColor: palette.border, color: palette.muted }}
                  >
                    {currentBucket.closedReason || "Delivery slots are closed for this date."}
                  </div>
                ) : groupedSlots.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed px-4 py-6 text-center text-[12.5px]"
                    style={{ borderColor: palette.border, color: palette.muted }}
                  >
                    No open delivery slots on this date. Please select another day above.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {groupedSlots.map((group) => (
                      <div key={group.label} className="space-y-2">
                        <div
                          className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider"
                          style={{ color: palette.muted }}
                        >
                          <Clock className="size-3.5" />
                          <span>{group.label}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          {group.items.map((slot) => {
                            const selected = pickedSlot?.id === slot.id && pickedSlot?.date === slot.date;
                            const disabled = !slot.available;
                            return (
                              <button
                                key={`${slot.date}-${slot.id}`}
                                type="button"
                                disabled={disabled}
                                onClick={() => setPickedSlot(slot)}
                                className="relative flex flex-col items-start justify-center rounded-xl border-[1.5px] px-3 py-3 text-left transition disabled:opacity-40 cursor-pointer"
                                style={{
                                  borderColor: selected ? palette.primary : palette.border,
                                  backgroundColor: selected ? palette.primarySoft : palette.surfaceAlt,
                                  color: selected ? palette.primary : palette.text,
                                }}
                              >
                                <div className="flex w-full items-center justify-between gap-1.5">
                                  <span className="text-[13.5px] font-extrabold tabular-nums">
                                    {formatTimeRangeShort(slot.start_time, slot.end_time)}
                                  </span>
                                  {selected ? (
                                    <span
                                      className="grid size-4.5 shrink-0 place-items-center rounded-full"
                                      style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                                    >
                                      <Check className="size-2.5 stroke-[3]" />
                                    </span>
                                  ) : null}
                                </div>
                                <div
                                  className="mt-0.5 flex w-full items-center justify-between gap-1 text-[11px] font-medium"
                                  style={{ color: selected ? palette.primary : palette.muted }}
                                >
                                  <span className="truncate">{slot.label}</span>
                                  {disabled ? (
                                    <span className="shrink-0 font-bold text-rose-500">
                                      {slot.is_full ? "Full" : "Closed"}
                                    </span>
                                  ) : slot.remaining_capacity <= 5 ? (
                                    <span className="shrink-0 font-bold">
                                      {slot.remaining_capacity} left
                                    </span>
                                  ) : null}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Sticky Footer Inside Cart Panel */}
      <div
        className="shrink-0 border-t px-4 py-3.5 shadow-lg"
        style={{ backgroundColor: palette.surface, borderColor: palette.border }}
      >
        <div className={`space-y-3 ${wrapClass}`}>
          <div
            className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[11.5px] font-semibold"
            style={{ backgroundColor: palette.surfaceAlt, color: palette.text }}
          >
            <Info className="size-4 shrink-0" style={{ color: palette.primary }} />
            <span>You can change or cancel your delivery slot before packing starts</span>
          </div>

          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              onConfirm({
                mode: "schedule",
                date: activeDate,
                slot: pickedSlot,
              });
              onBack();
            }}
            className="flex h-12 w-full items-center justify-center rounded-xl text-[14.5px] font-extrabold shadow-xs transition hover:opacity-95 disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
          >
            {pickedSlot
              ? `Confirm · ${formatTimeRangeShort(pickedSlot.start_time, pickedSlot.end_time)}`
              : "Select a Time Slot"}
          </button>
        </div>
      </div>
    </div>
  );
}

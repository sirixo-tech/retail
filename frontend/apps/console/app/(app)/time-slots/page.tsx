"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import Link from "next/link";
import { Button, PageHeader, StatusBadge, TimePicker, notify } from "@selfx/ui";
import {
  Clock,
  Plus,
  Edit2,
  Trash2,
  ArrowLeft,
  Store,
  Monitor,
  Calendar,
  Truck,
  Search,
  Check,
  AlertTriangle,
  Layers,
  ChevronRight,
} from "lucide-react";

interface Category {
  id: string;
  name: string;
  code?: string;
}

interface TimeSlotItem {
  id: string;
  tenant_id: string;
  store_id: string | null;
  name: string;
  start_time: string;
  end_time: string;
  days_of_week: number[] | null;
  channels: string[];
  category_ids: string[];
  sort_order: number;
  is_active: boolean;
  is_available_now?: boolean;
  linked_items_count?: number;
  linked_categories_count?: number;
}

const DAYS = [
  { val: 0, label: "Su", full: "Sun" },
  { val: 1, label: "Mo", full: "Mon" },
  { val: 2, label: "Tu", full: "Tue" },
  { val: 3, label: "We", full: "Wed" },
  { val: 4, label: "Th", full: "Thu" },
  { val: 5, label: "Fr", full: "Fri" },
  { val: 6, label: "Sa", full: "Sat" },
];

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.split("=")[1] || "") : "";
}

function formatTime12(timeStr: string): string {
  if (!timeStr) return "";
  const parts = timeStr.split(":");
  let h = parseInt(parts[0] || "0", 10);
  const m = parts[1] || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12;
  h = h ? h : 12;
  return `${h.toString().padStart(2, "0")}:${m} ${ampm}`;
}

function timeToPercent(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(":").map(Number);
  return ((h * 60 + (m || 0)) / 1440) * 100;
}

export default function TimeSlotsPage() {
  const [slots, setSlots] = useState<TimeSlotItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingSlot, setEditingSlot] = useState<TimeSlotItem | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [saving, setSaving] = useState(false);

  const [formName, setFormName] = useState("");
  const [formStartTime, setFormStartTime] = useState("08:00");
  const [formEndTime, setFormEndTime] = useState("12:00");
  const [formDays, setFormDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [formChannels, setFormChannels] = useState<string[]>(["pos", "storefront"]);
  const [formCategoryIds, setFormCategoryIds] = useState<string[]>([]);
  const [formSortOrder, setFormSortOrder] = useState<number>(0);
  const [formIsActive, setFormIsActive] = useState<boolean>(true);
  const [catSearch, setCatSearch] = useState("");

  const [confirmDelete, setConfirmDelete] = useState<TimeSlotItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [resSlots, resCats] = await Promise.all([
        fetch("/api/v1/time-slots", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/catalog/own/categories", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);

      if (resSlots.ok) {
        const json = await resSlots.json();
        setSlots(json.data || []);
      }
      if (resCats.ok) {
        const json = await resCats.json();
        setCategories(json.data || []);
      }
    } catch {
      notify.error("Failed to load category availability windows.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handleOpenCreateAvailability() {
    setEditingSlot(null);
    setFormName("");
    setFormStartTime("08:00");
    setFormEndTime("12:00");
    setFormDays([0, 1, 2, 3, 4, 5, 6]);
    setFormChannels(["pos", "storefront"]);
    setFormCategoryIds([]);
    setFormSortOrder(0);
    setFormIsActive(true);
    setIsCreating(true);
  }

  function handleOpenEditAvailability(slot: TimeSlotItem) {
    setEditingSlot(slot);
    setFormName(slot.name);
    setFormStartTime(slot.start_time);
    setFormEndTime(slot.end_time);
    setFormDays(
      slot.days_of_week && slot.days_of_week.length > 0
        ? slot.days_of_week
        : [0, 1, 2, 3, 4, 5, 6],
    );
    setFormChannels(slot.channels || ["pos", "storefront"]);
    setFormCategoryIds(slot.category_ids || []);
    setFormSortOrder(slot.sort_order ?? 0);
    setFormIsActive(slot.is_active ?? true);
    setIsCreating(false);
  }

  function handleCancelAvailability() {
    setEditingSlot(null);
    setIsCreating(false);
  }

  function toggleDay(d: number) {
    setFormDays((prev) =>
      prev.includes(d)
        ? prev.filter((x) => x !== d)
        : [...prev, d].sort((a, b) => a - b),
    );
  }

  function toggleChannel(ch: string) {
    setFormChannels((prev) =>
      prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch],
    );
  }

  function toggleCategory(catId: string) {
    setFormCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((x) => x !== catId) : [...prev, catId],
    );
  }

  async function handleSaveAvailability() {
    if (!formName.trim()) {
      notify.error("Window name is required.");
      return;
    }
    if (!formStartTime || !formEndTime) {
      notify.error("Start and end time are required.");
      return;
    }
    if (formChannels.length === 0) {
      notify.error("Select at least one channel (POS or Online Storefront).");
      return;
    }

    setSaving(true);
    const payload = {
      name: formName.trim(),
      start_time: formStartTime,
      end_time: formEndTime,
      days_of_week: formDays,
      channels: formChannels,
      category_ids: formCategoryIds,
      sort_order: formSortOrder,
      is_active: formIsActive,
    };

    try {
      const url = editingSlot ? `/api/v1/time-slots/${editingSlot.id}` : "/api/v1/time-slots";
      const method = editingSlot ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || err?.message || "Failed to save availability window.");
      }

      notify.success(editingSlot ? "Availability window updated." : "Availability window created.");
      setEditingSlot(null);
      setIsCreating(false);
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to save availability window.");
    } finally {
      setSaving(false);
    }
  }

  async function executeConfirmedDelete() {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/time-slots/${confirmDelete.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      if (!res.ok) throw new Error("Delete failed.");
      notify.success("Availability window deleted.");
      setConfirmDelete(null);
      await loadData();
    } catch (e: unknown) {
      notify.error(e instanceof Error ? e.message : "Failed to delete.");
    } finally {
      setDeleting(false);
    }
  }

  const totalAvailabilitySlots = slots.length;
  const activeAvailabilitySlots = slots.filter((s) => s.is_active).length;

  const filteredCategories = useMemo(() => {
    if (!catSearch.trim()) return categories;
    const q = catSearch.toLowerCase();
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, catSearch]);

  const isAvailabilityFormOpen = isCreating || editingSlot !== null;
  const startPct = timeToPercent(formStartTime);
  const endPct = timeToPercent(formEndTime);
  const isOvernight = endPct < startPct;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        icon={<Clock className="h-5 w-5" />}
        title="Category Availability Windows"
        description="Control specific selling hours and days for product categories across POS counters and your Online Store."
        chips={[
          { label: `${totalAvailabilitySlots} total windows`, tone: "neutral" },
          { label: `${activeAvailabilitySlots} active`, tone: "success" },
        ]}
        actions={
          !isAvailabilityFormOpen ? (
            <Button variant="primary" onClick={handleOpenCreateAvailability}>
              <Plus className="h-4 w-4" /> Add Availability Window
            </Button>
          ) : null
        }
      />

      {!isAvailabilityFormOpen ? (
        <div className="space-y-6">
          {/* Helpful pointer to Online Store → Delivery Slots */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center gap-3 min-w-0">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                <Truck className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-ink">Looking for Online Checkout Delivery Slots?</div>
                <p className="text-xs text-muted">
                  Delivery Promise (Minutes vs. Days), scheduled storefront delivery windows, and holiday closures have moved to Online Store → Delivery Slots.
                </p>
              </div>
            </div>
            <Link
              href="/online-store/delivery-slots"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-line bg-surface-muted px-3.5 text-xs font-semibold text-ink transition hover:border-accent hover:text-accent"
            >
              Open Delivery Slots
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex items-start gap-3 rounded-2xl border border-accent/25 bg-accent-soft/60 p-4 text-xs text-ink">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink">
              <Calendar className="h-4 w-4" />
            </div>
            <div className="space-y-0.5">
              <div className="font-bold text-accent-strong">Channel Category Scheduling</div>
              <p className="text-ink/80 leading-relaxed">
                Restrict selected product categories to specific selling hours across POS counters, Online Storefront, or both.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-line bg-surface p-14 text-center space-y-2">
              <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-accent border-t-transparent" />
              <p className="text-xs text-muted">Loading category availability windows...</p>
            </div>
          ) : slots.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface p-14 text-center">
              <div className="mx-auto mb-3.5 grid h-12 w-12 place-items-center rounded-2xl border border-accent/20 bg-accent-soft text-accent">
                <Clock className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-bold text-ink">No category availability windows configured</h3>
              <p className="mt-1 text-xs text-muted max-w-md mx-auto leading-relaxed">
                Create selling windows to make seasonal, fresh, or flash-deal categories available only during configured store hours.
              </p>
              <Button
                variant="primary"
                onClick={handleOpenCreateAvailability}
                className="mt-5"
              >
                <Plus className="h-4 w-4" /> Add Availability Window
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {slots.map((slot) => {
                const sPct = timeToPercent(slot.start_time);
                const ePct = timeToPercent(slot.end_time);
                const overnight = ePct < sPct;
                const slotDays =
                  slot.days_of_week && slot.days_of_week.length > 0
                    ? slot.days_of_week
                    : [0, 1, 2, 3, 4, 5, 6];
                const allDays = slotDays.length === 7;

                return (
                  <div
                    key={slot.id}
                    className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/45 hover:shadow-sm"
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-ink tracking-tight">{slot.name}</h3>
                          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-muted">
                            <Clock className="h-3.5 w-3.5" />
                            <span>
                              {formatTime12(slot.start_time)} – {formatTime12(slot.end_time)}
                            </span>
                          </div>
                        </div>
                        <StatusBadge
                          status={slot.is_active ? "active" : "inactive"}
                          label={slot.is_active ? "Active" : "Inactive"}
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[9.5px] font-mono text-muted">
                          <span>12 AM</span>
                          <span>24H Schedule</span>
                          <span>12 AM</span>
                        </div>
                        <div className="relative h-2 overflow-hidden rounded-full bg-bg border border-line/60">
                          {overnight ? (
                            <>
                              <div
                                className="absolute inset-y-0 left-0 rounded-l-full bg-accent"
                                style={{ width: `${ePct}%` }}
                              />
                              <div
                                className="absolute inset-y-0 right-0 rounded-r-full bg-accent"
                                style={{ left: `${sPct}%`, width: `${100 - sPct}%` }}
                              />
                            </>
                          ) : (
                            <div
                              className="absolute inset-y-0 rounded-full bg-accent"
                              style={{
                                left: `${sPct}%`,
                                width: `${Math.max(3, ePct - sPct)}%`,
                              }}
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {DAYS.map((d) => {
                          const active = slotDays.includes(d.val);
                          return (
                            <span
                              key={d.val}
                              className={`grid h-6 w-6 place-items-center rounded-lg text-[10px] font-bold ${
                                active
                                  ? "border border-accent/25 bg-accent-soft text-accent-strong"
                                  : "bg-bg text-muted/40"
                              }`}
                            >
                              {d.label}
                            </span>
                          );
                        })}
                        {allDays && <span className="ml-1 text-[10.5px] text-muted">Daily</span>}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(slot.channels || ["pos", "storefront"]).includes("pos") && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[10.5px] font-medium text-ink">
                            <Monitor className="h-3 w-3 text-accent" /> POS Counter
                          </span>
                        )}
                        {(slot.channels || ["pos", "storefront"]).includes("storefront") && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[10.5px] font-medium text-ink">
                            <Store className="h-3 w-3 text-accent" /> Online Store
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-line/70 pt-3">
                      <div className="text-[11px] text-muted">
                        <span className="font-semibold text-ink">{slot.category_ids?.length || 0}</span> categories ·{" "}
                        <span className="font-semibold text-ink">{slot.linked_items_count || 0}</span> items
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleOpenEditAvailability(slot)}
                        >
                          <Edit2 className="h-3.5 w-3.5" /> Edit
                        </Button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(slot)}
                          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-danger shadow-2xs transition hover:border-danger/40 hover:bg-danger-soft/50"
                          title="Delete availability window"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Single Page Add / Edit Availability Form */
        <div className="space-y-5">
          <button
            type="button"
            onClick={handleCancelAvailability}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted hover:text-accent transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to category availability windows
          </button>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-5">
              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                    <Clock className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-ink">Schedule Details</h2>
                    <p className="text-xs text-muted mt-0.5">
                      Set active hours and operational days when linked retail categories can be sold.
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-ink mb-1.5">
                      Window Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="e.g. Fresh Produce Morning Hours"
                      className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-ink mb-1.5">
                        Start Time <span className="text-rose-500">*</span>
                      </label>
                      <TimePicker
                        value={formStartTime}
                        onChange={setFormStartTime}
                        placeholder="Start time"
                        triggerClassName="h-10 bg-bg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-ink mb-1.5">
                        End Time <span className="text-rose-500">*</span>
                      </label>
                      <TimePicker
                        value={formEndTime}
                        onChange={setFormEndTime}
                        placeholder="End time"
                        triggerClassName="h-10 bg-bg text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <label className="text-xs font-semibold text-ink">Days of Week</label>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setFormDays([1, 2, 3, 4, 5])}
                          className="cursor-pointer font-semibold text-sky-700 hover:underline dark:text-sky-300"
                        >
                          Weekdays
                        </button>
                        <span className="text-muted">·</span>
                        <button
                          type="button"
                          onClick={() => setFormDays([0, 6])}
                          className="cursor-pointer font-semibold text-sky-700 hover:underline dark:text-sky-300"
                        >
                          Weekends
                        </button>
                        <span className="text-muted">·</span>
                        <button
                          type="button"
                          onClick={() => setFormDays([0, 1, 2, 3, 4, 5, 6])}
                          className="cursor-pointer font-semibold text-accent hover:underline"
                        >
                          All
                        </button>
                        <span className="text-muted">·</span>
                        <button
                          type="button"
                          onClick={() => setFormDays([])}
                          className="cursor-pointer font-medium text-muted hover:underline"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-7 gap-1.5">
                      {DAYS.map((d) => {
                        const active = formDays.includes(d.val);
                        return (
                          <button
                            type="button"
                            key={d.val}
                            onClick={() => toggleDay(d.val)}
                            className={`cursor-pointer rounded-xl border p-2 text-center transition ${
                              active
                                ? "border-sky-400 bg-sky-50 text-sky-900 font-bold shadow-2xs dark:border-sky-700 dark:bg-sky-950/45 dark:text-sky-200"
                                : "border-line bg-bg text-muted hover:text-ink"
                            }`}
                          >
                            <div className="text-xs font-bold">{d.label}</div>
                            <div className="text-[10px] opacity-80">{d.full}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                    <Store className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-ink">Channels &amp; Ordering Surfaces</h2>
                    <p className="text-xs text-muted mt-0.5">
                      Choose where this availability window applies.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      id: "pos",
                      title: "POS Counter",
                      desc: "Cashier billing terminals enforce this selling window live.",
                      icon: Monitor,
                    },
                    {
                      id: "storefront",
                      title: "Online Storefront",
                      desc: "Online shoppers can order linked items only inside these hours.",
                      icon: Store,
                    },
                  ].map((ch) => {
                    const Icon = ch.icon;
                    const active = formChannels.includes(ch.id);
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => toggleChannel(ch.id)}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition ${
                          active
                            ? "border-accent bg-accent-soft/50"
                            : "border-line bg-bg/40 hover:bg-surface-muted/60"
                        }`}
                      >
                        <div
                          className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${
                            active ? "bg-accent text-accent-ink" : "border border-line bg-surface text-muted"
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">{ch.title}</span>
                            <span
                              className={`grid h-4.5 w-4.5 shrink-0 place-items-center rounded border ${
                                active ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface"
                              }`}
                            >
                              {active ? <Check className="h-3 w-3" /> : null}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-muted leading-relaxed">{ch.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                      <Layers className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-bold text-ink">Linked Store Categories</h2>
                        <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                          {formCategoryIds.length} selected
                        </span>
                      </div>
                      <p className="text-xs text-muted mt-0.5">
                        Products in selected categories automatically follow this window.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setFormCategoryIds(categories.map((c) => c.id))}
                      className="cursor-pointer font-semibold text-accent hover:underline"
                    >
                      Select all
                    </button>
                    <span className="text-muted">·</span>
                    <button
                      type="button"
                      onClick={() => setFormCategoryIds([])}
                      className="cursor-pointer text-muted hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder="Filter categories..."
                    className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                  {filteredCategories.map((cat) => {
                    const selected = formCategoryIds.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => toggleCategory(cat.id)}
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
                          selected
                            ? "border-accent bg-accent-soft text-accent-strong font-semibold"
                            : "border-line bg-bg/50 text-ink hover:border-accent/40"
                        }`}
                      >
                        <span
                          className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${
                            selected
                              ? "border-accent bg-accent text-accent-ink"
                              : "border-line bg-surface"
                          }`}
                        >
                          {selected ? <Check className="h-2.5 w-2.5" /> : null}
                        </span>
                        <span className="truncate">{cat.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Sticky Preview & Save Sidebar */}
            <div className="lg:col-span-4">
              <div className="sticky top-16 rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">
                    Live Schedule Summary
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      formIsActive
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                        : "bg-surface-muted text-muted border border-line"
                    }`}
                  >
                    {formIsActive ? "Active" : "Paused"}
                  </span>
                </div>

                <div>
                  <div className="text-sm font-bold text-ink">
                    {formName.trim() || "Untitled Window"}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 font-mono text-xs font-medium text-sky-700 dark:text-sky-300">
                    <Clock className="h-3.5 w-3.5" />
                    {formatTime12(formStartTime)} – {formatTime12(formEndTime)}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-2.5 relative overflow-hidden rounded-full bg-bg border border-line/70">
                    {isOvernight ? (
                      <>
                        <div className="absolute inset-y-0 left-0 bg-sky-500" style={{ width: `${endPct}%` }} />
                        <div
                          className="absolute inset-y-0 right-0 bg-accent"
                          style={{ left: `${startPct}%`, width: `${100 - startPct}%` }}
                        />
                      </>
                    ) : (
                      <div
                        className="absolute inset-y-0 rounded-full bg-gradient-to-r from-sky-500 to-accent"
                        style={{ left: `${startPct}%`, width: `${Math.max(4, endPct - startPct)}%` }}
                      />
                    )}
                  </div>
                  <div className="flex justify-between text-[9.5px] font-mono text-muted">
                    <span>12a</span>
                    <span>6a</span>
                    <span>12p</span>
                    <span>6p</span>
                    <span>12a</span>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-3">
                  <div className="flex flex-wrap gap-1">
                    {DAYS.map((d) => {
                      const on = formDays.includes(d.val);
                      return (
                        <span
                          key={d.val}
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            on
                              ? "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                              : "bg-surface text-muted/50 border border-line/60"
                          }`}
                        >
                          {d.label}
                        </span>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {formChannels.includes("pos") && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent-strong border border-accent/25">
                        <Monitor className="h-3 w-3" /> POS
                      </span>
                    )}
                    {formChannels.includes("storefront") && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent-strong border border-accent/25">
                        <Store className="h-3 w-3" /> Storefront
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted">
                      <Layers className="h-3 w-3" /> {formCategoryIds.length} categories
                    </span>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/60 p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.target.checked)}
                    className="h-4 w-4 rounded accent-accent"
                  />
                  <span className="text-xs font-semibold text-ink">Window Active</span>
                </label>

                <div className="flex flex-col gap-2 pt-2 border-t border-line">
                  <Button
                    type="button"
                    variant="primary"
                    disabled={saving}
                    onClick={() => void handleSaveAvailability()}
                    className="w-full"
                  >
                    {saving ? "Saving..." : editingSlot ? "Save Changes" : "Create Window"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={handleCancelAvailability}
                    className="w-full"
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Styled Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-ink">Delete Availability Window?</h3>
                  <p className="text-xs text-muted">{confirmDelete.name}</p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-muted">
                Linked categories will no longer be restricted by this selling window.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-muted/50 px-5 py-3.5">
              <Button variant="secondary" onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={deleting}
                onClick={() => void executeConfirmedDelete()}
              >
                {deleting ? "Deleting..." : "Delete"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

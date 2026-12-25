"use client";

import { formatInr } from "@selfx/types";
import { StickySettingsSaveBar, notify } from "@selfx/ui";
import {
  ArrowRight,
  Banknote,
  Bike,
  Car,
  Check,
  Copy,
  ExternalLink,
  FileText,
  IdCard,
  MessageSquare,
  Pencil,
  Phone,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Trash2,
  Truck,
  Users,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

type DeliverySettings = {
  share_phone: boolean;
  masked_calling_enabled: boolean;
  notify_new_order: boolean;
  notify_chat: boolean;
  vehicle: string;
  note: string;
};

type ManagedDriver = {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  email: string;
  vehicle?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
  license_number?: string | null;
  active_orders_count: number;
  delivered_count: number;
  cod_pending_paise: number;
  cod_in_hand_paise?: number;
  cod_cash_in_hand_paise?: number;
  cod_collected_paise?: number;
  cod_remitted_paise?: number;
};

const DEFAULT_SETTINGS: DeliverySettings = {
  share_phone: true,
  masked_calling_enabled: false,
  notify_new_order: true,
  notify_chat: true,
  vehicle: "",
  note: "",
};

const DRIVER_VEHICLE_TYPES = [
  { id: "Motorcycle", label: "Motorcycle", icon: Bike, desc: "Fast city runs" },
  { id: "Scooter", label: "Scooter", icon: Bike, desc: "Agile urban trips" },
  { id: "EV Scooter", label: "EV Scooter", icon: Zap, desc: "Zero-emission EV" },
  { id: "Bicycle", label: "Bicycle", icon: Bike, desc: "Hyperlocal lanes" },
  { id: "Delivery Van", label: "Delivery Van", icon: Truck, desc: "Bulk parcels" },
  { id: "Car", label: "Car", icon: Car, desc: "All-weather express" },
] as const;

function csrf(): string {
  if (typeof document === "undefined") return "";
  return (
    decodeURIComponent(
      document.cookie
        .split("; ")
        .find((row) => row.startsWith("XSRF-TOKEN="))
        ?.slice("XSRF-TOKEN=".length) ?? "",
    ) || ""
  );
}

function resolveVehicleType(d: ManagedDriver): string {
  return (d.vehicle_type || d.driver_vehicle_type || d.vehicle || "Motorcycle").trim() || "Motorcycle";
}

function resolveVehicleNumber(d: ManagedDriver): string {
  return (d.vehicle_number || d.driver_vehicle_number || "").trim();
}

function resolveCodInHandPaise(d: ManagedDriver): number {
  return d.cod_in_hand_paise ?? d.cod_cash_in_hand_paise ?? d.cod_pending_paise ?? 0;
}

export function DeliveryDriversSettingsPanel() {
  const [settings, setSettings] = useState<DeliverySettings>(DEFAULT_SETTINGS);
  const [initialSettings, setInitialSettings] = useState<DeliverySettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [drivers, setDrivers] = useState<ManagedDriver[]>([]);
  const [loadingDrivers, setLoadingDrivers] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

  // Edit Vehicle & Driver Settings modal
  const [editingDriver, setEditingDriver] = useState<ManagedDriver | null>(null);
  const [editVehicleType, setEditVehicleType] = useState<string>("Motorcycle");
  const [editVehicleNumber, setEditVehicleNumber] = useState<string>("");
  const [editLicenseNumber, setEditLicenseNumber] = useState<string>("");
  const [savingDriver, setSavingDriver] = useState(false);

  // Deactivate confirmation modal
  const [deactivateTarget, setDeactivateTarget] = useState<ManagedDriver | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  // Settle COD remittance modal
  const [settleTarget, setSettleTarget] = useState<ManagedDriver | null>(null);
  const [settleAmountRupees, setSettleAmountRupees] = useState<string>("");
  const [settleReference, setSettleReference] = useState<string>("");
  const [settleNote, setSettleNote] = useState<string>("");
  const [settlingCod, setSettlingCod] = useState(false);

  async function loadDrivers() {
    setLoadingDrivers(true);
    try {
      const res = await fetch("/api/v1/delivery/drivers", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: { drivers?: ManagedDriver[] } };
        setDrivers(body.data?.drivers ?? []);
      }
    } finally {
      setLoadingDrivers(false);
    }
  }

  useEffect(() => {
    void loadDrivers();
    fetch("/api/v1/delivery/settings", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (body?.data) {
          const loaded: DeliverySettings = {
            share_phone: body.data.share_phone ?? DEFAULT_SETTINGS.share_phone,
            masked_calling_enabled:
              body.data.masked_calling_enabled ??
              body.data.delivery_preferences?.masked_calling_enabled ??
              DEFAULT_SETTINGS.masked_calling_enabled,
            notify_new_order: body.data.notify_new_order ?? DEFAULT_SETTINGS.notify_new_order,
            notify_chat: body.data.notify_chat ?? DEFAULT_SETTINGS.notify_chat,
            vehicle: body.data.vehicle ?? DEFAULT_SETTINGS.vehicle,
            note: body.data.note ?? DEFAULT_SETTINGS.note,
          };
          setSettings(loaded);
          setInitialSettings(loaded);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const hasChanges = JSON.stringify(settings) !== JSON.stringify(initialSettings);

  function openEditDriver(driver: ManagedDriver) {
    setEditingDriver(driver);
    setEditVehicleType(resolveVehicleType(driver));
    setEditVehicleNumber(resolveVehicleNumber(driver));
    setEditLicenseNumber((driver.license_number || "").trim());
  }

  function openSettleCod(driver: ManagedDriver) {
    const inHand = resolveCodInHandPaise(driver);
    setSettleTarget(driver);
    setSettleAmountRupees(inHand > 0 ? (inHand / 100).toFixed(2) : "");
    setSettleReference("");
    setSettleNote("");
  }

  async function handleSettleCod(e: FormEvent) {
    e.preventDefault();
    if (!settleTarget) return;
    const parsedRupees = Number(settleAmountRupees);
    const amountPaise = Math.round(parsedRupees * 100);
    if (!Number.isFinite(parsedRupees) || amountPaise < 1) {
      notify.error("Enter a valid settlement amount greater than ₹0.00.");
      return;
    }
    setSettlingCod(true);
    try {
      const res = await fetch(
        `/api/v1/delivery/drivers/${encodeURIComponent(settleTarget.id)}/cod-remit`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({
            amount_paise: amountPaise,
            reference: settleReference.trim() || null,
            note: settleNote.trim() || null,
          }),
        },
      );
      const body = (await res.json().catch(() => null)) as {
        data?: {
          cod_collected_paise?: number;
          cod_remitted_paise?: number;
          cod_cash_in_hand_paise?: number;
          reference?: string;
        };
        error?: { message?: string };
        message?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          body?.error?.message || body?.message || "Could not record COD remittance.",
        );
      }
      const nextInHand = body?.data?.cod_cash_in_hand_paise;
      setDrivers((prev) =>
        prev.map((d) =>
          d.id === settleTarget.id
            ? {
                ...d,
                cod_in_hand_paise:
                  typeof nextInHand === "number"
                    ? nextInHand
                    : Math.max(0, resolveCodInHandPaise(d) - amountPaise),
                cod_cash_in_hand_paise:
                  typeof nextInHand === "number"
                    ? nextInHand
                    : Math.max(0, resolveCodInHandPaise(d) - amountPaise),
                cod_collected_paise: body?.data?.cod_collected_paise ?? d.cod_collected_paise,
                cod_remitted_paise: body?.data?.cod_remitted_paise ?? d.cod_remitted_paise,
              }
            : d,
        ),
      );
      notify.success(
        `Settled ${formatInr(amountPaise)} COD from ${settleTarget.name}${
          body?.data?.reference ? ` (${body.data.reference})` : ""
        }.`,
      );
      setSettleTarget(null);
      void loadDrivers();
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not record COD remittance.");
    } finally {
      setSettlingCod(false);
    }
  }

  async function handleSaveDriverVehicle(e: FormEvent) {
    e.preventDefault();
    if (!editingDriver) return;
    setSavingDriver(true);
    try {
      const cleanType = editVehicleType.trim() || "Motorcycle";
      const cleanPlate = editVehicleNumber.trim().toUpperCase();
      const cleanLicense = editLicenseNumber.trim().toUpperCase();
      const res = await fetch(`/api/v1/delivery/drivers/${encodeURIComponent(editingDriver.id)}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          vehicle_type: cleanType,
          vehicle_number: cleanPlate || null,
          license_number: cleanLicense || null,
          vehicle: cleanPlate ? `${cleanType} · ${cleanPlate}` : cleanType,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { drivers?: ManagedDriver[]; driver?: ManagedDriver };
        error?: { message?: string };
        message?: string;
      } | null;
      if (!res.ok) {
        throw new Error(body?.error?.message || body?.message || "Could not update driver vehicle details.");
      }
      if (Array.isArray(body?.data?.drivers)) {
        setDrivers(body.data.drivers);
      } else {
        setDrivers((prev) =>
          prev.map((d) =>
            d.id === editingDriver.id
              ? {
                  ...d,
                  vehicle: cleanType,
                  vehicle_type: cleanType,
                  driver_vehicle_type: cleanType,
                  vehicle_number: cleanPlate || null,
                  driver_vehicle_number: cleanPlate || null,
                  license_number: cleanLicense || null,
                }
              : d,
          ),
        );
      }
      setEditingDriver(null);
      notify.success(`Updated vehicle details for ${editingDriver.name}.`);
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not update driver vehicle details.");
    } finally {
      setSavingDriver(false);
    }
  }

  async function handleSave(e?: FormEvent) {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/delivery/settings", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify(settings),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || body?.message || "Failed to update delivery settings.");
      }
      setInitialSettings(settings);
      notify.success("Delivery & Driver PWA preferences saved.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeactivateDriver() {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      const res = await fetch(`/api/v1/delivery/drivers/${encodeURIComponent(deactivateTarget.id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: { drivers?: ManagedDriver[] } };
        if (body.data?.drivers) {
          setDrivers(body.data.drivers);
        } else {
          setDrivers((prev) => prev.filter((d) => d.id !== deactivateTarget.id));
        }
        notify.success(`${deactivateTarget.name} deactivated from delivery fleet.`);
        setDeactivateTarget(null);
      } else {
        const body = await res.json().catch(() => null);
        notify.error(body?.error?.message || "Could not deactivate delivery driver.");
      }
    } catch {
      notify.error("Could not deactivate delivery driver.");
    } finally {
      setDeactivating(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[260px] items-center justify-center text-[13.5px] font-medium text-muted">
        <RefreshCw className="mr-2 size-4 animate-spin text-accent" />
        Loading delivery fleet &amp; Driver PWA settings...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div>
          <h2 className="text-[16.5px] font-semibold text-ink">Delivery fleet &amp; Driver PWA</h2>
          <p className="mt-0.5 text-[13.5px] text-muted">
            Manage delivery riders, assign vehicle types &amp; registration plates, and configure live tracking privacy &amp; Driver PWA alerts. Shipping fees live under{" "}
            <Link href="/online-store/shipping" className="font-semibold text-accent hover:underline">
              Shipping &amp; Fees
            </Link>
            .
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            const url = `${window.location.origin}/driver-app`;
            void navigator.clipboard.writeText(url);
            setCopiedLink(true);
            notify.success("Driver PWA URL copied to clipboard.");
            setTimeout(() => setCopiedLink(false), 2000);
          }}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
        >
          {copiedLink ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} className="text-muted" />}
          <span>{copiedLink ? "Driver PWA URL Copied" : "Copy Driver PWA URL"}</span>
        </button>
      </div>

      {/* Card 1: Active Delivery Fleet */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5">
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
              <Users size={18} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15.5px] font-semibold text-ink">Active delivery fleet</h3>
                <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200">
                  {drivers.length} active {drivers.length === 1 ? "rider" : "riders"}
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-muted">
                Riders sign into <code className="font-mono text-ink">/driver-app</code> with their Staff email &amp; password or registered mobile + OTP. Onboard new drivers centrally in Team &rarr; Staff.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/driver-app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-surface-muted"
            >
              <Smartphone size={15} className="text-muted" />
              <span>Open Driver PWA</span>
              <ExternalLink size={13} className="text-muted" />
            </Link>
            <Link
              href="/staff?role=delivery"
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-2xs hover:opacity-95"
            >
              <span>Add Driver in Staff</span>
              <ArrowRight size={15} />
            </Link>
          </div>
        </div>

        <div className="p-5">
          {loadingDrivers ? (
            <div className="py-6 text-center text-[13px] text-muted">Loading delivery drivers...</div>
          ) : drivers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line p-6 text-center text-[13.5px] text-muted space-y-3">
              <p>
                No delivery drivers configured yet. Add a staff member with the <strong className="font-semibold text-ink">Delivery</strong> role to activate them in your fleet.
              </p>
              <Link
                href="/staff?role=delivery"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95"
              >
                <span>Add Driver in Staff</span>
                <ArrowRight size={14} />
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                    <th className="pb-3 pr-4">Delivery partner</th>
                    <th className="pb-3 px-3">Staff contact</th>
                    <th className="pb-3 px-3">Vehicle &amp; registration</th>
                    <th className="pb-3 px-3 text-right">Active trips</th>
                    <th className="pb-3 px-3 text-right">Delivered</th>
                    <th className="pb-3 px-3 text-right">COD in hand</th>
                    <th className="pb-3 pl-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {drivers.map((d) => {
                    const vType = resolveVehicleType(d);
                    const vPlate = resolveVehicleNumber(d);
                    return (
                      <tr key={d.id} className="hover:bg-surface-muted/40">
                        <td className="py-3.5 pr-4 font-semibold text-ink">
                          <div className="flex items-center gap-2.5">
                            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-[12px] font-semibold text-accent">
                              {d.name.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate">{d.name}</div>
                              {d.license_number ? (
                                <div className="text-[11px] font-normal text-muted font-mono">
                                  DL: {d.license_number}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-mono text-[12.5px] text-ink">{d.phone || "—"}</div>
                          {d.email ? <div className="text-[11.5px] text-muted truncate max-w-[200px]">{d.email}</div> : null}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[12px] font-semibold text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-200">
                              <Bike size={12} />
                              {vType}
                            </span>
                            {vPlate ? (
                              <span className="inline-flex items-center rounded-lg border border-line bg-surface-muted px-2 py-0.5 font-mono text-[11.5px] font-semibold text-ink">
                                {vPlate}
                              </span>
                            ) : (
                              <span className="text-[11.5px] text-muted">No plate set</span>
                            )}
                          </div>
                        </td>
                        <td className="num py-3.5 px-3 text-right font-semibold text-accent">{d.active_orders_count}</td>
                        <td className="num py-3.5 px-3 text-right font-semibold text-emerald-600">{d.delivered_count}</td>
                        <td className="num py-3.5 px-3 text-right font-semibold text-amber-600">
                          {formatInr(resolveCodInHandPaise(d))}
                        </td>
                        <td className="py-3.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openSettleCod(d)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[12px] font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950/80 cursor-pointer"
                            >
                              <Banknote size={12} />
                              <span>Settle COD</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditDriver(d)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                            >
                              <Pencil size={12} className="text-accent" />
                              <span>Edit Vehicle</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeactivateTarget(d)}
                              title="Deactivate driver"
                              className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Card 2: Store-wide Delivery Preferences */}
      <form id="delivery-driver-settings-form" onSubmit={(e) => void handleSave(e)} className="space-y-5">
        <div className="rounded-2xl border border-line bg-surface p-6 space-y-4">
          <div className="flex items-center gap-3 border-b border-line pb-4">
            <div className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Phone size={18} />
            </div>
            <div>
              <h3 className="text-[15.5px] font-semibold text-ink">Customer contact privacy &amp; driver alerts</h3>
              <p className="text-[13px] text-muted">
                Control live tracking phone visibility, dispatch notes, and Driver PWA chime notifications store-wide.
              </p>
            </div>
          </div>

          {[
            {
              key: "share_phone" as const,
              icon: Phone,
              iconClass: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300",
              title: "Share driver phone number on live tracking",
              desc: "Displays a click-to-call button for customers when an order is Out for Delivery.",
            },
            {
              key: "masked_calling_enabled" as const,
              icon: ShieldCheck,
              iconClass: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300",
              title: "Enable Masked Branded Calling (Hide Customer & Driver Personal Numbers)",
              desc: "Routes delivery calls through your configured telephony integration (Exotel, Knowlarity, or Twilio) so neither customer nor rider sees personal mobile numbers.",
            },
            {
              key: "notify_new_order" as const,
              icon: Truck,
              iconClass: "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300",
              title: "Alert drivers when a new online order arrives",
              desc: "Triggers chime audio and incoming dispatch prompt inside the Driver PWA.",
            },
            {
              key: "notify_chat" as const,
              icon: MessageSquare,
              iconClass: "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300",
              title: "Alert drivers when a customer sends a chat message",
              desc: "Plays instant chime notification on new customer tracking messages.",
            },
          ].map((item) => {
            const Icon = item.icon;
            const checked = settings[item.key];
            return (
              <div
                key={item.key}
                onClick={() => setSettings({ ...settings, [item.key]: !checked })}
                className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4 transition hover:bg-surface-muted/40"
              >
                <div className="flex items-center gap-3.5">
                  <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${item.iconClass}`}>
                    <Icon size={18} />
                  </span>
                  <div>
                    <div className="text-[14.5px] font-semibold text-ink">{item.title}</div>
                    <p className="text-[13px] text-muted">{item.desc}</p>
                    {item.key === "masked_calling_enabled" ? (
                      <Link
                        href="/integrations/voice_calling"
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
                      >
                        Configure telephony provider in Integrations <ArrowRight size={12} />
                      </Link>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSettings({ ...settings, [item.key]: !checked });
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    checked ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      checked ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            );
          })}

          <div className="pt-2">
            <label className="mb-1.5 block text-[13.5px] font-semibold text-ink">
              <span className="inline-flex items-center gap-1.5">
                <FileText size={14} className="text-muted" />
                Dispatch notes for drivers / store team
              </span>
            </label>
            <textarea
              value={settings.note}
              onChange={(e) => setSettings({ ...settings, note: e.target.value })}
              maxLength={240}
              placeholder="e.g. Insulated bag required for dairy & frozen items. Carry ₹2,000 change float for COD."
              className="min-h-24 w-full rounded-xl border border-line bg-surface p-3.5 text-[14px] text-ink outline-none focus:border-accent"
            />
          </div>
        </div>

        <StickySettingsSaveBar
          saving={saving}
          isDirty={hasChanges}
          dirtyLabel="Unsaved delivery preferences"
          cleanLabel="Delivery preferences synced"
          saveLabel="Save delivery preferences"
          formId="delivery-driver-settings-form"
          disabled={!hasChanges}
          onDiscard={hasChanges ? () => setSettings(initialSettings) : undefined}
          unsavedGuardLabel="Delivery & Driver PWA settings"
        />
      </form>

      {/* Edit Vehicle & Driver Details Modal */}
      {editingDriver ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink">
                  <Bike size={18} />
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold text-ink">Edit Vehicle &amp; Driver Profile</h3>
                  <p className="text-[13px] text-muted">
                    {editingDriver.name} {editingDriver.phone ? `· ${editingDriver.phone}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !savingDriver && setEditingDriver(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDriverVehicle(e)} className="space-y-4">
              <div>
                <label className="mb-2 block text-[13px] font-semibold text-ink">Vehicle Type *</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {DRIVER_VEHICLE_TYPES.map((vt) => {
                    const Icon = vt.icon;
                    const active = editVehicleType.toLowerCase() === vt.id.toLowerCase();
                    return (
                      <button
                        key={vt.id}
                        type="button"
                        onClick={() => setEditVehicleType(vt.id)}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left transition cursor-pointer ${
                          active
                            ? "border-accent bg-accent-soft text-accent font-semibold"
                            : "border-line bg-surface text-ink hover:bg-surface-muted"
                        }`}
                      >
                        <Icon size={15} className="shrink-0" />
                        <span className="text-[12.5px] truncate">{vt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-[13px] font-semibold text-ink">
                    Vehicle Number / Registration Plate
                  </label>
                  <input
                    type="text"
                    value={editVehicleNumber}
                    onChange={(e) => setEditVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. KA-01-AB-1234"
                    maxLength={40}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13.5px] uppercase text-ink outline-none focus:border-accent"
                  />
                  <p className="mt-1 text-[11.5px] text-muted">
                    Shown on order details &amp; customer live tracking.
                  </p>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                    <IdCard size={13} className="text-muted" />
                    Driving License Number
                  </label>
                  <input
                    type="text"
                    value={editLicenseNumber}
                    onChange={(e) => setEditLicenseNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. KA01-20210045678"
                    maxLength={40}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13.5px] uppercase text-ink outline-none focus:border-accent"
                  />
                  <p className="mt-1 text-[11.5px] text-muted">Optional compliance record.</p>
                </div>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  disabled={savingDriver}
                  onClick={() => setEditingDriver(null)}
                  className="h-10 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingDriver}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <Save size={14} />
                  <span>{savingDriver ? "Saving..." : "Save Vehicle Details"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Settle COD Cash Remittance Modal */}
      {settleTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
                  <Banknote size={18} />
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold text-ink">Settle Driver COD Cash</h3>
                  <p className="text-[13px] text-muted">
                    {settleTarget.name} {settleTarget.phone ? `· ${settleTarget.phone}` : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={settlingCod}
                onClick={() => setSettleTarget(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 dark:border-amber-800/70 dark:bg-amber-950/30">
              <div>
                <p className="text-[11.5px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  Current COD in hand
                </p>
                <p className="num mt-0.5 text-[18px] font-bold text-ink">
                  {formatInr(resolveCodInHandPaise(settleTarget))}
                </p>
              </div>
              {resolveCodInHandPaise(settleTarget) > 0 ? (
                <button
                  type="button"
                  onClick={() =>
                    setSettleAmountRupees((resolveCodInHandPaise(settleTarget) / 100).toFixed(2))
                  }
                  className="h-8 rounded-lg border border-amber-300 bg-surface px-3 text-[12px] font-semibold text-amber-800 hover:bg-amber-100/70 dark:border-amber-700 dark:text-amber-200 cursor-pointer"
                >
                  Full amount
                </button>
              ) : null}
            </div>

            <form onSubmit={(e) => void handleSettleCod(e)} className="space-y-4">
              <div>
                <label className="block text-[13px] font-semibold text-ink">
                  Amount received (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={settleAmountRupees}
                  onChange={(e) => setSettleAmountRupees(e.target.value)}
                  placeholder="e.g. 1250.00"
                  className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] font-semibold text-ink outline-none focus:border-accent"
                />
                <p className="mt-1 text-[11.5px] text-muted">
                  Posts a remittance entry into the rider COD ledger and reduces cash in hand immediately.
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-ink">
                  Reference / Receipt # (optional)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={settleReference}
                  onChange={(e) => setSettleReference(e.target.value)}
                  placeholder="e.g. CASH-SHIFT-01 or UPI UTR"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-ink">
                  Note (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="e.g. Handed over to store manager at closing"
                  className="mt-1.5 w-full rounded-xl border border-line bg-surface p-3 text-[13px] text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  disabled={settlingCod}
                  onClick={() => setSettleTarget(null)}
                  className="h-10 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={settlingCod}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <Banknote size={14} />
                  <span>{settlingCod ? "Recording..." : "Confirm COD Settlement"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Deactivate Driver Confirmation Modal */}
      {deactivateTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-ink">Deactivate delivery driver?</h3>
              <button
                type="button"
                disabled={deactivating}
                onClick={() => setDeactivateTarget(null)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-[13px] text-muted">
              <strong className="font-semibold text-ink">{deactivateTarget.name}</strong> will be marked inactive and removed from dispatch assignments. You can re-activate them anytime under Team &rarr; Staff.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deactivating}
                onClick={() => setDeactivateTarget(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deactivating}
                onClick={() => void confirmDeactivateDriver()}
                className="h-9 rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {deactivating ? "Deactivating..." : "Deactivate"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

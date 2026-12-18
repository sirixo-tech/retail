"use client";

import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ExternalLink,
  FileText,
  Mail,
  MessageCircle,
  MessageSquare,
  PackageCheck,
  Receipt,
  Save,
  Truck,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { notify } from "@selfx/ui";

interface ChannelReadiness {
  configured: boolean;
  connected: boolean;
  status: string;
  missing_reason: string | null;
  sender: string | null;
}

interface ChannelStatusMap {
  whatsapp: ChannelReadiness;
  email: ChannelReadiness;
  sms: ChannelReadiness;
}

type EventChannelToggles = {
  email: boolean;
  sms: boolean;
  whatsapp: boolean;
};

type SupplierMatrix = Record<string, EventChannelToggles>;

const SUPPLIER_EVENTS: {
  key: string;
  label: string;
  description: string;
  recipient: "Supplier" | "Retailer";
}[] = [
  {
    key: "po_created",
    label: "Purchase Order Created",
    description: "Notify supplier immediately when a new PO is issued.",
    recipient: "Supplier",
  },
  {
    key: "quotation_sent",
    label: "Quotation Created & Sent",
    description: "Notify retailer when supplier submits a quotation with PDF download.",
    recipient: "Retailer",
  },
  {
    key: "quotation_accepted",
    label: "Quotation Accepted",
    description: "Notify supplier when retailer approves their quotation.",
    recipient: "Supplier",
  },
  {
    key: "order_confirmed",
    label: "Order Confirmed",
    description: "Notify retailer that order is confirmed and will be delivered soon.",
    recipient: "Retailer",
  },
  {
    key: "delivery_date_set",
    label: "Delivery Date Set / Updated",
    description: "Notify retailer on every delivery date set or rescheduled by supplier.",
    recipient: "Retailer",
  },
  {
    key: "order_delivered",
    label: "Order Delivered (GRN Ready)",
    description: "Notify retailer upon delivery arrival so GRN verification can begin.",
    recipient: "Retailer",
  },
  {
    key: "grn_accepted",
    label: "GRN Accepted (Payment Clearance)",
    description: "Notify supplier when goods are verified and moved to payment clearance.",
    recipient: "Supplier",
  },
];

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-accent" : "bg-line"
      }`}
    >
      <span
        className={`inline-block size-5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function SupplierNotificationsPanel({
  whatsappEnabled,
  lowStockEmailAlerts,
  emailReceiptsEnabled,
  onToggleWhatsappInvoice,
  onToggleLowStockDigest,
  onToggleEmailReceipts,
  registerSave,
}: {
  whatsappEnabled: boolean;
  lowStockEmailAlerts: boolean;
  emailReceiptsEnabled: boolean;
  onToggleWhatsappInvoice: (v: boolean) => void;
  onToggleLowStockDigest: (v: boolean) => void;
  onToggleEmailReceipts: (v: boolean) => void;
  registerSave?: (save: () => Promise<boolean>) => void;
}) {
  const [matrix, setMatrix] = useState<SupplierMatrix>({});
  const [channels, setChannels] = useState<ChannelStatusMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const matrixRef = useRef<SupplierMatrix>({});

  useEffect(() => {
    matrixRef.current = matrix;
  }, [matrix]);

  useEffect(() => {
    void fetch("/api/v1/tenant/supplier-notifications", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (body?.data?.events) {
          setMatrix(body.data.events);
          matrixRef.current = body.data.events;
        }
        if (body?.data?.channels) setChannels(body.data.channels);
      })
      .finally(() => setLoading(false));
  }, []);

  function setCell(eventKey: string, channel: keyof EventChannelToggles, value: boolean) {
    setMatrix((prev) => ({
      ...prev,
      [eventKey]: {
        email: prev[eventKey]?.email ?? true,
        sms: prev[eventKey]?.sms ?? true,
        whatsapp: prev[eventKey]?.whatsapp ?? true,
        [channel]: value,
      },
    }));
  }

  async function saveMatrix(silentSuccess = false): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/tenant/supplier-notifications", {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ events: matrixRef.current }),
      });
      if (res.ok) {
        if (!silentSuccess) {
          notify.success("Supplier & alert notification matrix saved.");
        }
        return true;
      } else {
        const body = await res.json().catch(() => null);
        notify.error(body?.error?.message ?? "Could not save notification matrix.");
        return false;
      }
    } catch {
      notify.error("Could not save notification matrix.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  const saveMatrixRef = useRef<() => Promise<boolean>>(async () => true);
  saveMatrixRef.current = () => saveMatrix(true);

  useEffect(() => {
    if (!registerSave) return;
    registerSave(() => saveMatrixRef.current());
    return () => {
      registerSave(async () => true);
    };
  }, [registerSave]);

  const waReady = channels?.whatsapp?.configured ?? false;
  const emailReady = channels?.email?.configured ?? false;
  const smsReady = channels?.sms?.configured ?? false;

  return (
    <div className="space-y-6">
      {/* Header matching /online-store/settings Notifications */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
        <div>
          <h2 className="text-[16.5px] font-semibold text-ink">
            Retailer ↔ Supplier Notifications &amp; Store Alerts
          </h2>
          <p className="mt-0.5 text-[13.5px] text-ink-3">
            Control outbound Email, SMS, and WhatsApp alerts powered by your store&apos;s connected Integrations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "whatsapp", label: "WhatsApp", ready: waReady, href: "/integrations/whatsapp" },
              { id: "email", label: "Email SMTP", ready: emailReady, href: "/integrations/email" },
              { id: "sms", label: "SMS Gateway", ready: smsReady, href: "/integrations/sms" },
            ] as const
          ).map((ch) => (
            <Link
              key={ch.id}
              href={ch.href}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                ch.ready
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300"
              }`}
            >
              {ch.ready ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
              {ch.label}: {ch.ready ? "Connected" : "Not Configured"}
            </Link>
          ))}
        </div>
      </div>

      {/* Section 1: 3 Notification Preference Rows */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink-2">
            <Bell size={18} />
          </span>
          <div>
            <h3 className="text-[15.5px] font-semibold text-ink">
              Automated Customer &amp; Owner Alerts
            </h3>
            <p className="mt-0.5 text-[13px] text-ink-3">
              Toggle digital invoices, daily inventory digests, and transactional receipts. Uses your Store Integrations.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {/* Row 1: WhatsApp PDF Invoice */}
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <FileText size={18} />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-ink">
                    Send digital PDF invoice on WhatsApp after POS &amp; Online sale
                  </div>
                  <p className="text-[13px] text-ink-3">
                    Automatically generates a GST-compliant PDF invoice and delivers it to the customer&apos;s WhatsApp number.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={whatsappEnabled}
                onChange={onToggleWhatsappInvoice}
                label="Send digital PDF invoice on WhatsApp after POS & Online sale"
              />
            </div>
            {whatsappEnabled && !waReady && !loading && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle size={14} />
                  WhatsApp Business integration is not configured yet — PDF invoices will not be sent until connected.
                </span>
                <Link
                  href="/integrations/whatsapp"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  Configure WhatsApp <ExternalLink size={12} />
                </Link>
              </div>
            )}
          </div>

          {/* Row 2: Daily Low-Stock & Expiry Digest */}
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300">
                  <PackageCheck size={18} />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-ink">
                    Send daily low-stock &amp; expiry digest to store owner email
                  </div>
                  <p className="text-[13px] text-ink-3">
                    Delivers a daily morning summary of items below reorder point and batches expiring within 30 days.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={lowStockEmailAlerts}
                onChange={onToggleLowStockDigest}
                label="Send daily low-stock & expiry digest to store owner email"
              />
            </div>
            {lowStockEmailAlerts && !emailReady && !loading && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle size={14} />
                  Email (SMTP) integration is not configured yet — daily digests cannot be emailed until connected.
                </span>
                <Link
                  href="/integrations/email"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  Configure Email <ExternalLink size={12} />
                </Link>
              </div>
            )}
          </div>

          {/* Row 3: Transactional Email Receipts */}
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300">
                  <Receipt size={18} />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-ink">
                    Send transactional email receipts on completed orders
                  </div>
                  <p className="text-[13px] text-ink-3">
                    Emails customers an itemized receipt with the PDF invoice attached whenever a POS or Online order completes.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={emailReceiptsEnabled}
                onChange={onToggleEmailReceipts}
                label="Send transactional email receipts on completed orders"
              />
            </div>
            {emailReceiptsEnabled && !emailReady && !loading && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle size={14} />
                  Email (SMTP) integration is not configured yet — receipts will not be emailed until connected.
                </span>
                <Link
                  href="/integrations/email"
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  Configure Email <ExternalLink size={12} />
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Section 2: Retailer <-> Supplier Order Lifecycle Notification Matrix */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink-2">
              <Truck size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-semibold text-ink">
                Retailer ↔ Supplier Order Lifecycle Matrix
              </h3>
              <p className="mt-0.5 text-[13px] text-ink-3">
                Choose which channels trigger automatically at each Purchase Order, Quotation, Delivery, and Approval milestone.
                {registerSave ? " Saves with the Save Settings bar below." : ""}
              </p>
            </div>
          </div>
          {!registerSave ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveMatrix(false)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
            >
              <Save size={14} />
              {saving ? "Saving..." : "Save Matrix"}
            </button>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-bg/70 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              <tr>
                <th className="px-4 py-3">Lifecycle Event</th>
                <th className="px-3 py-3">Recipient</th>
                <th className="px-3 py-3 text-center">
                  <span className="inline-flex items-center gap-1">
                    <Mail size={13} /> Email
                  </span>
                </th>
                <th className="px-3 py-3 text-center">
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare size={13} /> SMS
                  </span>
                </th>
                <th className="px-3 py-3 text-center">
                  <span className="inline-flex items-center gap-1">
                    <MessageCircle size={13} /> WhatsApp
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {SUPPLIER_EVENTS.map((ev) => {
                const row = matrix[ev.key] ?? { email: true, sms: true, whatsapp: true };
                return (
                  <tr key={ev.key} className="hover:bg-bg/50">
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-ink">{ev.label}</div>
                      <div className="mt-0.5 text-[11.5px] text-ink-3">{ev.description}</div>
                    </td>
                    <td className="px-3 py-3.5">
                      <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                        {ev.recipient}
                      </span>
                    </td>
                    <td className="px-3 py-3.5 text-center">
                      <ToggleSwitch
                        checked={row.email}
                        onChange={(v) => setCell(ev.key, "email", v)}
                        label={`${ev.label} Email`}
                      />
                    </td>
                    <td className="px-3 py-3.5 text-center">
                      <ToggleSwitch
                        checked={row.sms}
                        onChange={(v) => setCell(ev.key, "sms", v)}
                        label={`${ev.label} SMS`}
                      />
                    </td>
                    <td className="px-3 py-3.5 text-center">
                      <ToggleSwitch
                        checked={row.whatsapp}
                        onChange={(v) => setCell(ev.key, "whatsapp", v)}
                        label={`${ev.label} WhatsApp`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-bg/50 p-4">
          <div>
            <div className="text-[14px] font-semibold text-ink">
              Manage Messaging Integrations
            </div>
            <div className="mt-0.5 text-[13px] text-ink-3">
              WhatsApp Business, Email SMTP, and SMS (TRAI DLT) credentials are managed centrally in Integrations.
            </div>
          </div>
          <Link
            href="/integrations"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-white hover:bg-accent-hover"
          >
            Open Integrations <ExternalLink size={13} />
          </Link>
        </div>
      </section>
    </div>
  );
}

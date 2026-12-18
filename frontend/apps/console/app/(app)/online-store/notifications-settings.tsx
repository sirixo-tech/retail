"use client";

import {
  Bell,
  CheckCircle2,
  Link2,
  ListChecks,
  Mail,
  Palette,
  Plus,
  Reply,
  RotateCcw,
  Send,
  ShoppingBag,
  Smartphone,
  Store,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export type NotificationTemplateKey =
  | "customer_order_placed"
  | "customer_order_accepted"
  | "customer_order_dispatched"
  | "customer_order_delivered"
  | "customer_order_cancelled"
  | "staff_new_order";

export interface EmailDesignTemplate {
  subject: string;
  header_title: string;
  intro: string;
  text_above_button: string;
  button_label: string;
  footer_line: string;
  header_color: string;
  show_items: boolean;
  show_tracking_button: boolean;
}

export interface StorefrontNotificationsConfig {
  push: {
    staff_new_order: boolean;
    customer_order_confirmation: boolean;
    customer_status_updates: boolean;
    statuses: {
      confirmed: boolean;
      preparing: boolean;
      ready: boolean;
      delivered: boolean;
      cancelled: boolean;
    };
  };
  customer_emails: {
    order_confirmation: boolean;
    status_updates: boolean;
    statuses: {
      confirmed: boolean;
      preparing: boolean;
      ready: boolean;
      delivered: boolean;
      cancelled: boolean;
    };
  };
  store_emails: {
    enabled: boolean;
    recipients: string[];
  };
  sender: {
    from_name: string;
    reply_to_email: string;
  };
  templates: Record<NotificationTemplateKey, EmailDesignTemplate>;
}

const BRAND_ORANGE = "#ea580c";

export const DEFAULT_STOREFRONT_NOTIFICATIONS: StorefrontNotificationsConfig = {
  push: {
    staff_new_order: true,
    customer_order_confirmation: true,
    customer_status_updates: true,
    statuses: {
      confirmed: true,
      preparing: true,
      ready: true,
      delivered: true,
      cancelled: true,
    },
  },
  customer_emails: {
    order_confirmation: true,
    status_updates: true,
    statuses: {
      confirmed: true,
      preparing: true,
      ready: true,
      delivered: true,
      cancelled: true,
    },
  },
  store_emails: {
    enabled: false,
    recipients: [],
  },
  sender: {
    from_name: "",
    reply_to_email: "",
  },
  templates: {
    customer_order_placed: {
      subject: "Your order {{order_number}}",
      header_title: "Order confirmation",
      intro: "Hi {{customer_name}},\n\nThanks for your order! Here are the details:",
      text_above_button: "Track your order anytime with the button below.",
      button_label: "Track your order",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: true,
      show_tracking_button: true,
    },
    customer_order_accepted: {
      subject: "Order {{order_number}} is now in preparation",
      header_title: "Order in preparation",
      intro: "Hi {{customer_name}},\n\nGood news! Our team at {{store_name}} is packing your order #{{order_number}}.",
      text_above_button: "Check live packing & dispatch progress below.",
      button_label: "Track your order",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: true,
      show_tracking_button: true,
    },
    customer_order_dispatched: {
      subject: "Update on order {{order_number}}: {{status}}",
      header_title: "{{status}}",
      intro: "Hi {{customer_name}},\n\nYour order #{{order_number}} is now {{status}}. Keep your verification code handy when collecting or receiving.",
      text_above_button: "View rider details and live tracking below.",
      button_label: "Track live order",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: false,
      show_tracking_button: true,
    },
    customer_order_delivered: {
      subject: "Delivered! Order {{order_number}} from {{store_name}}",
      header_title: "Order delivered & receipt",
      intro: "Hi {{customer_name}},\n\nYour order #{{order_number}} has been delivered! Thank you for shopping with {{store_name}}.",
      text_above_button: "Review your tax invoice receipt anytime below.",
      button_label: "View invoice & receipt",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: true,
      show_tracking_button: true,
    },
    customer_order_cancelled: {
      subject: "Notice: Order {{order_number}} has been cancelled",
      header_title: "Order cancellation & refund notice",
      intro: "Hi {{customer_name}},\n\nYour order #{{order_number}} at {{store_name}} was cancelled. Any prepaid amount will be refunded to your original payment method in 3–5 business days.",
      text_above_button: "Review your order summary anytime with the button below.",
      button_label: "View order summary",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: false,
      show_tracking_button: true,
    },
    staff_new_order: {
      subject: "[New Order] {{order_number}} — {{total}}",
      header_title: "New storefront order arrived",
      intro: "Hello team,\n\nA new order #{{order_number}} was placed by {{customer_name}} for {{total}}.",
      text_above_button: "Open the order desk to pack or assign a delivery partner.",
      button_label: "View order",
      footer_line: "© {{year}} {{store_name}}. Powered by {{app_name}}.",
      header_color: BRAND_ORANGE,
      show_items: true,
      show_tracking_button: true,
    },
  },
};

export function mergeNotificationsConfig(
  incoming?: Partial<StorefrontNotificationsConfig> | null,
): StorefrontNotificationsConfig {
  const base = DEFAULT_STOREFRONT_NOTIFICATIONS;
  const src = incoming ?? {};
  const templates = { ...base.templates };
  (Object.keys(base.templates) as NotificationTemplateKey[]).forEach((k) => {
    if (src.templates?.[k]) {
      const merged = { ...base.templates[k], ...src.templates[k] };
      if (!merged.header_color || merged.header_color.toLowerCase() === "#111827") {
        merged.header_color = BRAND_ORANGE;
      }
      templates[k] = merged;
    }
  });
  return {
    push: {
      ...base.push,
      ...(src.push ?? {}),
      statuses: { ...base.push.statuses, ...(src.push?.statuses ?? {}) },
    },
    customer_emails: {
      ...base.customer_emails,
      ...(src.customer_emails ?? {}),
      statuses: { ...base.customer_emails.statuses, ...(src.customer_emails?.statuses ?? {}) },
    },
    store_emails: {
      ...base.store_emails,
      ...(src.store_emails ?? {}),
      recipients: Array.isArray(src.store_emails?.recipients) ? src.store_emails.recipients : [],
    },
    sender: { ...base.sender, ...(src.sender ?? {}) },
    templates,
  };
}

const TEMPLATE_TABS: { key: NotificationTemplateKey; label: string; sampleStatus: string }[] = [
  { key: "customer_order_placed", label: "Order Placed", sampleStatus: "Confirmed" },
  { key: "customer_order_accepted", label: "In Preparation", sampleStatus: "Preparing" },
  { key: "customer_order_dispatched", label: "Dispatched / Ready", sampleStatus: "Out for Delivery" },
  { key: "customer_order_delivered", label: "Delivered & Invoice", sampleStatus: "Delivered" },
  { key: "customer_order_cancelled", label: "Cancelled & Refund", sampleStatus: "Cancelled" },
  { key: "staff_new_order", label: "Team Alert", sampleStatus: "New Order" },
];

const PLACEHOLDERS = [
  "{{store_name}}",
  "{{customer_name}}",
  "{{order_number}}",
  "{{status}}",
  "{{total}}",
  "{{branch_name}}",
  "{{tracking_url}}",
  "{{year}}",
  "{{app_name}}",
];

function BrandSwitch({ checked, onChange, disabled }: { checked: boolean; onChange: (val: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-40 ${
        checked ? "bg-accent" : "bg-slate-300"
      }`}
    >
      <span
        className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export function StorefrontNotificationsPanel({
  value,
  storeName,
  onChange,
  onPersist,
}: {
  value?: Partial<StorefrontNotificationsConfig> | null;
  storeName: string;
  primaryColor?: string;
  onChange: (next: StorefrontNotificationsConfig) => void;
  onPersist?: (next: StorefrontNotificationsConfig, toastMessage?: string) => void;
}) {
  const cfg = useMemo(() => mergeNotificationsConfig(value), [value]);
  const [newEmailInput, setNewEmailInput] = useState("");
  const [emailInputError, setEmailInputError] = useState<string | null>(null);
  const [activeTplKey, setActiveTplKey] = useState<NotificationTemplateKey>("customer_order_placed");
  const [activeField, setActiveField] = useState<
    "subject" | "header_title" | "intro" | "text_above_button" | "button_label" | "footer_line"
  >("intro");
  const fieldRefs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});

  const activeTpl = cfg.templates[activeTplKey] ?? DEFAULT_STOREFRONT_NOTIFICATIONS.templates.customer_order_placed;
  const activeTabMeta = TEMPLATE_TABS.find((t) => t.key === activeTplKey) ?? TEMPLATE_TABS[0];

  const emitToggle = (next: StorefrontNotificationsConfig, toastMessage: string) => {
    if (onPersist) {
      onPersist(next, toastMessage);
    } else {
      onChange(next);
    }
  };

  const updatePush = (patch: Partial<StorefrontNotificationsConfig["push"]>, toastMessage = "Push notification preference saved.") =>
    emitToggle({ ...cfg, push: { ...cfg.push, ...patch } }, toastMessage);

  const updateCustomerEmail = (
    patch: Partial<StorefrontNotificationsConfig["customer_emails"]>,
    toastMessage = "Customer email preference saved.",
  ) => emitToggle({ ...cfg, customer_emails: { ...cfg.customer_emails, ...patch } }, toastMessage);

  const updateTemplate = (patch: Partial<EmailDesignTemplate>) =>
    onChange({
      ...cfg,
      templates: {
        ...cfg.templates,
        [activeTplKey]: { ...activeTpl, ...patch },
      },
    });

  const addStoreEmail = () => {
    const clean = newEmailInput.trim().toLowerCase();
    if (!clean) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setEmailInputError("Enter a valid email address.");
      return;
    }
    if (cfg.store_emails.recipients.includes(clean)) {
      setEmailInputError("Already added to your alert list.");
      return;
    }
    if (cfg.store_emails.recipients.length >= 20) {
      setEmailInputError("Maximum 20 recipient emails allowed.");
      return;
    }
    setEmailInputError(null);
    setNewEmailInput("");
    emitToggle(
      {
        ...cfg,
        store_emails: {
          ...cfg.store_emails,
          recipients: [...cfg.store_emails.recipients, clean],
        },
      },
      `Added ${clean} to team alert recipients.`,
    );
  };

  const insertPlaceholder = (token: string) => {
    const currentVal = String(activeTpl[activeField] ?? "");
    const el = fieldRefs.current[activeField];
    if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const nextVal = currentVal.slice(0, start) + token + currentVal.slice(end);
      updateTemplate({ [activeField]: nextVal });
      window.setTimeout(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      }, 0);
    } else {
      updateTemplate({ [activeField]: currentVal ? `${currentVal} ${token}` : token });
    }
  };

  const interpolatePreview = (text: string) => {
    const vars: Record<string, string> = {
      store_name: storeName || "My Store",
      branch_name: "Main Branch",
      customer_name: "Ada",
      order_number: "ORD-1001",
      status: activeTabMeta.sampleStatus,
      total: "₹240.00",
      total_amount: "₹240.00",
      tracking_url: `${typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim() ? `https://${process.env.NEXT_PUBLIC_BRAND_DOMAIN.trim()}` : "")}/track`,
      year: String(new Date().getFullYear()),
      app_name: (process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() || storeName || "STORE").toUpperCase(),
    };
    return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => vars[k] ?? `{{${k}}}`);
  };

  const [emailConnected, setEmailConnected] = useState<boolean | null>(null);

  useEffect(() => {
    void fetch("/api/v1/integrations/channel-status", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        setEmailConnected(Boolean(body?.data?.channels?.email?.configured));
      })
      .catch(() => setEmailConnected(false));
  }, []);

  const brandHeaderColor =
    activeTpl.header_color?.trim() && activeTpl.header_color.trim().toLowerCase() !== "#111827"
      ? activeTpl.header_color.trim()
      : BRAND_ORANGE;

  return (
    <div className="space-y-6">
      {/* Top Intro Header (Image 2 style) */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-[16.5px] font-semibold text-slate-900">Notifications</h2>
          <p className="mt-0.5 text-[13.5px] text-slate-500">
            Choose which push alerts and order emails guests and staff receive, and customize email confirmation copy.
          </p>
        </div>
        {emailConnected === false ? (
          <a
            href="/integrations/email"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
          >
            Email Integration Not Configured — Configure →
          </a>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
            <CheckCircle2 size={13} />
            {emailConnected === null ? "Checking Email Integration..." : "Store Email Connected"}
          </span>
        )}
      </div>

      {/* Section 1: Push Notifications (Images 2 & 3 style) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600">
              <Smartphone size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Push notifications</h3>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Send Firebase alerts to staff (admin web and POS) and signed-in customers when they are away from the app.
              </p>
            </div>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
            FCM Live
          </span>
        </div>

        <div className="space-y-3">
          {/* Staff New Order */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600">
                <Bell size={18} />
              </span>
              <div>
                <div className="text-[14.5px] font-semibold text-slate-900">Staff new order</div>
                <p className="text-[13px] text-slate-500">
                  Notify paired POS registers and signed-in admin browsers when a live order arrives.
                </p>
              </div>
            </div>
            <BrandSwitch checked={cfg.push.staff_new_order} onChange={(v) => updatePush({ staff_new_order: v })} />
          </div>

          {/* Customer Order Confirmation */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600">
                <Smartphone size={18} />
              </span>
              <div>
                <div className="text-[14.5px] font-semibold text-slate-900">Customer order confirmation</div>
                <p className="text-[13px] text-slate-500">
                  Notify the signed-in shopper when their order is placed. Guests without an account do not receive push.
                </p>
              </div>
            </div>
            <BrandSwitch
              checked={cfg.push.customer_order_confirmation}
              onChange={(v) => updatePush({ customer_order_confirmation: v })}
            />
          </div>

          {/* Customer Status Updates + 2-Column Grid (Image 3) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600">
                  <Bell size={18} />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-slate-900">Customer status updates</div>
                  <p className="text-[13px] text-slate-500">
                    Notify the signed-in customer when an order moves to a selected status.
                  </p>
                </div>
              </div>
              <BrandSwitch
                checked={cfg.push.customer_status_updates}
                onChange={(v) => updatePush({ customer_status_updates: v })}
              />
            </div>

            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div className="text-[13.5px] font-semibold text-slate-800">Send for these statuses</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(
                  [
                    { key: "confirmed", label: "Confirmed" },
                    { key: "preparing", label: "Preparing" },
                    { key: "ready", label: "Ready" },
                    { key: "delivered", label: "Delivered" },
                    { key: "cancelled", label: "Cancelled" },
                  ] as const
                ).map((st) => {
                  const enabled = Boolean(cfg.push.statuses[st.key]);
                  return (
                    <div
                      key={st.key}
                      className={`flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 transition ${
                        !cfg.push.customer_status_updates ? "opacity-50" : ""
                      }`}
                    >
                      <span className="text-[14px] font-medium text-slate-800">{st.label}</span>
                      <BrandSwitch
                        disabled={!cfg.push.customer_status_updates}
                        checked={enabled}
                        onChange={(v) =>
                          updatePush({
                            statuses: { ...cfg.push.statuses, [st.key]: v },
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-[12.5px] text-slate-500">
                Turn off any status you do not want to push. Confirmation pushes are not affected.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Store Inbox & Sender Identity */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600">
              <Store size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Store inbox &amp; sender identity</h3>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Team alert email recipients and outgoing store From / Reply-To headers.
              </p>
            </div>
          </div>
          <BrandSwitch
            checked={cfg.store_emails.enabled}
            onChange={(v) =>
              emitToggle(
                { ...cfg, store_emails: { ...cfg.store_emails, enabled: v } },
                v ? "Store inbox alerts enabled." : "Store inbox alerts paused.",
              )
            }
          />
        </div>

        <div className="space-y-3">
          <label className="block text-[13.5px] font-semibold text-slate-700">
            Team alert recipients (New live orders across Online, POS, Kiosk · max 20)
          </label>
          <div className="flex items-center gap-2.5">
            <input
              type="email"
              value={newEmailInput}
              onChange={(e) => {
                setNewEmailInput(e.target.value);
                setEmailInputError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addStoreEmail();
                }
              }}
              placeholder="dispatch@yourstore.com"
              className="h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={addStoreEmail}
              className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
            >
              <Plus size={15} />
              <span>Add</span>
            </button>
          </div>
          {emailInputError ? <p className="text-[12.5px] font-medium text-rose-600">{emailInputError}</p> : null}

          {cfg.store_emails.recipients.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {cfg.store_emails.recipients.map((addr) => (
                <span
                  key={addr}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[12.5px] font-medium text-slate-700"
                >
                  <span>{addr}</span>
                  <button
                    type="button"
                    onClick={() =>
                      emitToggle(
                        {
                          ...cfg,
                          store_emails: {
                            ...cfg.store_emails,
                            recipients: cfg.store_emails.recipients.filter((r) => r !== addr),
                          },
                        },
                        `Removed ${addr} from team alert recipients.`,
                      )
                    }
                    className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[12.5px] text-slate-400">No store team recipients added yet.</p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-700">
              <Send size={13} className="text-accent" />
              <span>From display name</span>
            </label>
            <input
              type="text"
              value={cfg.sender.from_name}
              onChange={(e) => onChange({ ...cfg, sender: { ...cfg.sender, from_name: e.target.value } })}
              placeholder={storeName || "Your Store"}
              className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-700">
              <Reply size={13} className="text-accent" />
              <span>Customer reply-to address</span>
            </label>
            <input
              type="email"
              value={cfg.sender.reply_to_email}
              onChange={(e) => onChange({ ...cfg, sender: { ...cfg.sender, reply_to_email: e.target.value } })}
              placeholder="care@yourstore.com"
              className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
            />
          </div>
        </div>
      </section>

      {/* Section 3: Guest Emails Matrix (Images 3 & 4) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600">
              <Mail size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Guest emails</h3>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Order emails sent to the customer when they leave an email at checkout. Delivered via your store&apos;s{" "}
                <a href="/integrations/email" className="font-medium text-accent hover:underline">
                  Email Integration
                </a>{" "}
                settings.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
            <span className="text-[13px] font-medium text-slate-700">All status emails</span>
            <BrandSwitch
              checked={cfg.customer_emails.status_updates}
              onChange={(v) => updateCustomerEmail({ status_updates: v })}
            />
          </div>
        </div>

        <div className="space-y-3">
          {/* 1. Order confirmation */}
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3.5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600">
                <Mail size={18} />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-slate-900">Order confirmation</span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                    order.placed
                  </span>
                </div>
                <p className="text-[13px] text-slate-500">
                  Send a confirmation when a new order is placed or paid.
                </p>
              </div>
            </div>
            <BrandSwitch
              checked={cfg.customer_emails.order_confirmation}
              onChange={(v) => updateCustomerEmail({ order_confirmation: v })}
            />
          </div>

          {/* 2..5 Status Lifecycle Emails */}
          {(
            [
              {
                key: "confirmed",
                event: "order.confirmed",
                title: "Order confirmed by store",
                desc: "Sent when manual order confirmation is accepted.",
              },
              {
                key: "preparing",
                event: "order.accepted",
                title: "Customer order in preparation",
                desc: "Sent when staff begin picking and packing the order.",
              },
              {
                key: "ready",
                event: "order.dispatched",
                title: "Out for delivery / Ready for pickup",
                desc: "Includes verification OTP and live tracking link.",
              },
              {
                key: "delivered",
                event: "order.delivered",
                title: "Order delivered & tax invoice receipt",
                desc: "Sent on delivery or counter pickup completion.",
              },
              {
                key: "cancelled",
                event: "order.cancelled",
                title: "Order cancellation & refund notice",
                desc: "Sent if the order is cancelled or rejected.",
              },
            ] as const
          ).map((item) => (
            <div
              key={item.key}
              className={`flex items-center justify-between gap-4 rounded-2xl border p-4 transition ${
                cfg.customer_emails.status_updates
                  ? "border-slate-200 bg-white"
                  : "border-slate-100 bg-slate-50/40 opacity-55"
              }`}
            >
              <div className="flex items-center gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600">
                  <Mail size={18} />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14.5px] font-semibold text-slate-900">{item.title}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                      {item.event}
                    </span>
                  </div>
                  <p className="text-[13px] text-slate-500">{item.desc}</p>
                </div>
              </div>
              <BrandSwitch
                disabled={!cfg.customer_emails.status_updates}
                checked={cfg.customer_emails.statuses[item.key]}
                onChange={(v) =>
                  updateCustomerEmail({
                    statuses: { ...cfg.customer_emails.statuses, [item.key]: v },
                  })
                }
              />
            </div>
          ))}
        </div>
      </section>

      {/* Section 4: Email Design & Content + Live Preview (Image 4) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600">
              <Palette size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-semibold text-slate-900">Email design &amp; content</h3>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Personalize subject lines, body copy, accent color, item summary rows, and tracking button per email.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => updateTemplate({ ...DEFAULT_STOREFRONT_NOTIFICATIONS.templates[activeTplKey] })}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw size={14} />
            <span>Reset template</span>
          </button>
        </div>

        {/* Template Switcher Pills */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-1.5">
          {TEMPLATE_TABS.map((t) => {
            const active = activeTplKey === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTplKey(t.key)}
                className={`rounded-lg px-3.5 py-2 text-[13px] font-semibold transition cursor-pointer ${
                  active
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Split Editor & Inbox Preview (Image 4) */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.06fr_0.94fr] items-start">
          {/* Form Fields */}
          <div className="space-y-4">
            <div>
              <label className="block text-[13.5px] font-semibold text-slate-800">Subject</label>
              <input
                ref={(el) => { fieldRefs.current.subject = el; }}
                onFocus={() => setActiveField("subject")}
                type="text"
                value={activeTpl.subject}
                onChange={(e) => updateTemplate({ subject: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block text-[13.5px] font-semibold text-slate-800">Header title</label>
              <input
                ref={(el) => { fieldRefs.current.header_title = el; }}
                onFocus={() => setActiveField("header_title")}
                type="text"
                value={activeTpl.header_title}
                onChange={(e) => updateTemplate({ header_title: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="block text-[13.5px] font-semibold text-slate-800">Intro</label>
              <textarea
                ref={(el) => { fieldRefs.current.intro = el; }}
                onFocus={() => setActiveField("intro")}
                rows={3}
                value={activeTpl.intro}
                onChange={(e) => updateTemplate({ intro: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-slate-200 p-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[13.5px] font-semibold text-slate-800">Text above button</label>
                <input
                  ref={(el) => { fieldRefs.current.text_above_button = el; }}
                  onFocus={() => setActiveField("text_above_button")}
                  type="text"
                  value={activeTpl.text_above_button}
                  onChange={(e) => updateTemplate({ text_above_button: e.target.value })}
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-[13.5px] font-semibold text-slate-800">Button label</label>
                <input
                  ref={(el) => { fieldRefs.current.button_label = el; }}
                  onFocus={() => setActiveField("button_label")}
                  type="text"
                  value={activeTpl.button_label}
                  onChange={(e) => updateTemplate({ button_label: e.target.value })}
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1.4fr_1fr]">
              <div>
                <label className="block text-[13.5px] font-semibold text-slate-800">Copyright / partner line</label>
                <input
                  ref={(el) => { fieldRefs.current.footer_line = el; }}
                  onFocus={() => setActiveField("footer_line")}
                  type="text"
                  value={activeTpl.footer_line}
                  onChange={(e) => updateTemplate({ footer_line: e.target.value })}
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3.5 text-[14px] text-slate-900 outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-[13.5px] font-semibold text-slate-800">Brand accent color</label>
                <div className="mt-1.5 flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-2.5">
                  <input
                    type="color"
                    value={brandHeaderColor}
                    onChange={(e) => updateTemplate({ header_color: e.target.value })}
                    className="h-7 w-8 cursor-pointer rounded border-0 bg-transparent"
                  />
                  <input
                    type="text"
                    value={brandHeaderColor}
                    onChange={(e) => updateTemplate({ header_color: e.target.value })}
                    className="w-full bg-transparent font-mono text-[13px] text-slate-800 outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <div className="mb-2 text-[12.5px] font-semibold text-slate-700">
                Click to insert dynamic placeholder
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PLACEHOLDERS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => insertPlaceholder(tag)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[12px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer transition"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <ListChecks size={16} className="text-accent" />
                  <div>
                    <div className="text-[13.5px] font-semibold text-slate-900">Show order items</div>
                    <div className="text-[12px] text-slate-500">Item names, qty &amp; totals</div>
                  </div>
                </div>
                <BrandSwitch
                  checked={activeTpl.show_items}
                  onChange={(v) =>
                    emitToggle(
                      {
                        ...cfg,
                        templates: {
                          ...cfg.templates,
                          [activeTplKey]: { ...activeTpl, show_items: v },
                        },
                      },
                      "Email template item summary setting saved.",
                    )
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Link2 size={16} className="text-accent" />
                  <div>
                    <div className="text-[13.5px] font-semibold text-slate-900">Tracking CTA button</div>
                    <div className="text-[12px] text-slate-500">Opens live order tracker</div>
                  </div>
                </div>
                <BrandSwitch
                  checked={activeTpl.show_tracking_button}
                  onChange={(v) =>
                    emitToggle(
                      {
                        ...cfg,
                        templates: {
                          ...cfg.templates,
                          [activeTplKey]: { ...activeTpl, show_tracking_button: v },
                        },
                      },
                      "Email template tracking button setting saved.",
                    )
                  }
                />
              </div>
            </div>
          </div>

          {/* Right Live Inbox Preview (Image 4) */}
          <div className="xl:sticky xl:top-16 space-y-2.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-slate-700">Preview</span>
              <span className="max-w-[260px] truncate font-mono text-[12px] text-slate-400">
                {interpolatePreview(activeTpl.subject)}
              </span>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-100/70 p-4 sm:p-5 space-y-4">
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="h-2 w-full" style={{ backgroundColor: brandHeaderColor }} />
                <div className="p-5 sm:p-6 space-y-4">
                  <div className="text-center">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                      {(storeName || "MY STORE").toUpperCase()}
                    </div>
                    <h4 className="mt-1 text-[20px] font-semibold tracking-tight text-slate-900">
                      {interpolatePreview(activeTpl.header_title)}
                    </h4>
                  </div>

                  <div className="space-y-1.5 text-center text-[13.5px] text-slate-600">
                    {interpolatePreview(activeTpl.intro)
                      .split(/\r?\n/)
                      .filter(Boolean)
                      .map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-[13px] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Order number:</span>
                      <span className="font-semibold text-slate-900">ORD-1001</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Status:</span>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white"
                        style={{ backgroundColor: brandHeaderColor }}
                      >
                        {activeTabMeta.sampleStatus}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Total:</span>
                      <span className="text-[15px] font-semibold text-slate-900">₹240.00</span>
                    </div>
                  </div>

                  {activeTpl.show_items ? (
                    <div className="border-t border-slate-100 pt-3 text-[13px] space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">ITEMS</div>
                      <div className="flex items-center justify-between text-slate-700">
                        <span>
                          Sample Product <span className="text-slate-400">× 1</span>
                        </span>
                        <span className="font-medium text-slate-900">₹240.00</span>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-100 pt-2 font-semibold text-slate-900">
                        <span>Total:</span>
                        <span>₹240.00</span>
                      </div>
                    </div>
                  ) : null}

                  {activeTpl.text_above_button.trim() ? (
                    <p className="pt-1 text-center text-[12.5px] text-slate-500">
                      {interpolatePreview(activeTpl.text_above_button)}
                    </p>
                  ) : null}

                  {activeTpl.show_tracking_button ? (
                    <div className="pt-1 text-center">
                      <span
                        className="inline-flex items-center justify-center rounded-xl px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-2xs"
                        style={{ backgroundColor: brandHeaderColor }}
                      >
                        <ShoppingBag size={14} className="mr-1.5 opacity-90" />
                        {interpolatePreview(activeTpl.button_label || "Track your order")}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1 text-center">
                <div className="text-[13px] font-semibold tracking-wider text-accent">SELFX</div>
                <p className="text-[12px] text-slate-400">{interpolatePreview(activeTpl.footer_line)}</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

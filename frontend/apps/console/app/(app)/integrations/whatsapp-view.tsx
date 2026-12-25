"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  MessageCircle,
  RefreshCw,
  Send,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SettingsToggleRow, notify } from "@selfx/ui";

interface MetaTemplate {
  id?: string;
  name: string;
  category?: string;
  language?: string;
  status?: string;
}

interface WhatsappLogRow {
  id: string;
  recipient?: string | null;
  template?: string | null;
  status?: string | null;
  delivery_status?: string | null;
  provider_message_id?: string | null;
  created_at: string;
}

function csrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function WhatsappIntegrationView() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncingTpl, setSyncingTpl] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("disconnected");
  const [fields, setFields] = useState({
    waba_id: "",
    phone_number_id: "",
    api_version: "v21.0",
    verify_token: "",
    opt_in_required: true,
    default_invoice_template: "",
  });
  const [accessToken, setAccessToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [logs, setLogs] = useState<WhatsappLogRow[]>([]);
  const [testPhone, setTestPhone] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, tplRes, logRes] = await Promise.all([
        fetch("/api/v1/integrations/whatsapp", { credentials: "include" }),
        fetch("/api/v1/integrations/whatsapp/templates", { credentials: "include" }),
        fetch("/api/v1/integrations/whatsapp/delivery-logs", { credentials: "include" }),
      ]);
      if (cfgRes.ok) {
        const payload = (await cfgRes.json()).data;
        const cfg = payload?.integration ?? payload ?? {};
        const cfgFields = (cfg.fields && typeof cfg.fields === "object" ? cfg.fields : {}) as Record<string, unknown>;
        const resolvedEnabled =
          cfg.enabled === false
            ? false
            : typeof cfgFields.enabled === "boolean"
              ? cfgFields.enabled
              : typeof cfg.enabled === "boolean"
                ? cfg.enabled
                : typeof payload?.enabled === "boolean"
                  ? payload.enabled
                  : cfg.status === "connected" || cfg.status === "configured";

        setEnabled(resolvedEnabled);
        setStatus(String(cfg.status || "disconnected"));
        setFields((f) => ({
          ...f,
          waba_id: String(cfgFields.waba_id ?? cfgFields.business_account_id ?? ""),
          phone_number_id: String(cfgFields.phone_number_id ?? ""),
          api_version: String(cfgFields.api_version ?? "v21.0"),
          verify_token: String(cfgFields.verify_token ?? ""),
          opt_in_required: typeof cfgFields.opt_in_required === "boolean" ? cfgFields.opt_in_required : true,
          default_invoice_template: String(cfgFields.default_invoice_template ?? ""),
        }));
        if (typeof cfg.inbound_url === "string" && cfg.inbound_url.trim()) {
          setWebhookUrl(cfg.inbound_url.trim());
        }
        const secretKeys = Array.isArray(cfg.secret_keys) ? (cfg.secret_keys as string[]) : [];
        setAccessToken(secretKeys.includes("access_token") ? "••••••••••••••••" : "");
        setAppSecret(secretKeys.includes("app_secret") || secretKeys.includes("webhook_secret") ? "••••••••••••••••" : "");
      }
      if (tplRes.ok) setTemplates((await tplRes.json()).data?.templates || []);
      if (logRes.ok) setLogs((await logRes.json()).data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const secrets: Record<string, string> = {};
      if (accessToken && !accessToken.includes("••")) {
        secrets.access_token = accessToken.trim();
      }
      if (appSecret && !appSecret.includes("••")) {
        secrets.app_secret = appSecret.trim();
      }

      const cleanWaba = fields.waba_id.trim();
      const res = await fetch("/api/v1/integrations/whatsapp", {
        method: "PUT",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          enabled,
          fields: {
            waba_id: cleanWaba,
            business_account_id: cleanWaba,
            phone_number_id: fields.phone_number_id.trim(),
            api_version: fields.api_version.trim() || "v21.0",
            verify_token: fields.verify_token.trim(),
            opt_in_required: Boolean(fields.opt_in_required),
            default_invoice_template: fields.default_invoice_template.trim(),
            enabled,
          },
          secrets,
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Failed to save WhatsApp Business settings.");
        return;
      }
      notify.success("WhatsApp Business Cloud API configuration saved & encrypted.");
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function syncMetaTemplates() {
    setSyncingTpl(true);
    try {
      const res = await fetch("/api/v1/integrations/whatsapp/templates/sync", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Failed to sync Meta templates.");
      } else {
        setTemplates(b.data?.templates || []);
        notify.success(`Synced ${b.data?.synced_count ?? 0} Meta templates.`);
      }
    } finally {
      setSyncingTpl(false);
    }
  }

  async function sendTestMessage() {
    if (!testPhone.trim()) return;
    setTesting(true);
    try {
      const res = await fetch("/api/v1/integrations/whatsapp/send-test", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ to: testPhone.trim() }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Test WhatsApp message failed.");
      } else {
        notify.success(b?.data?.message ?? "Test WhatsApp message dispatched!");
        void load();
      }
    } finally {
      setTesting(false);
    }
  }

  if (loading) return <div className="p-10 text-center text-xs text-muted">Loading WhatsApp Business setup...</div>;

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/integrations" className="grid size-9 place-items-center rounded-xl border border-line bg-surface text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
            <MessageCircle className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-ink">WhatsApp Business Cloud API</h1>
            <p className="text-xs text-muted">Automated POS bills, storefront order updates, supplier POs, and Meta-approved templates.</p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${enabled ? "bg-emerald-50 text-emerald-700" : "bg-surface-muted text-muted"}`}>
          <span className={`size-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
          {enabled ? (status === "connected" ? "Connected" : "Enabled") : "Inactive"}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <form onSubmit={save} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-8">
          <div className="space-y-3 border-b border-line pb-4">
            <span className="block text-sm font-bold text-ink">Meta Business Connection</span>
            <SettingsToggleRow
              compact
              title="Enable WhatsApp Business Messaging"
              description="Send digital receipts and order status updates to customers via your Meta WhatsApp Cloud API account."
              checked={enabled}
              onChange={setEnabled}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              WhatsApp Business Account ID (WABA ID)
              <input required value={fields.waba_id} onChange={(e) => setFields({ ...fields, waba_id: e.target.value })} placeholder="104829103847123" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Phone Number ID
              <input required value={fields.phone_number_id} onChange={(e) => setFields({ ...fields, phone_number_id: e.target.value })} placeholder="102938475610293" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Permanent System User Access Token (Encrypted)
              <input type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} placeholder="EAAG..." className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Meta App Secret (Webhook HMAC — Encrypted)
              <input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder="••••••••" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Webhook Verify Token
              <input value={fields.verify_token} onChange={(e) => setFields({ ...fields, verify_token: e.target.value })} placeholder="selfx_wa_verify_2026" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Default Invoice Template Name
              <input value={fields.default_invoice_template} onChange={(e) => setFields({ ...fields, default_invoice_template: e.target.value })} placeholder="pos_invoice_receipt" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="space-y-3">
            <SettingsToggleRow
              compact
              title="Require Customer WhatsApp Opt-In"
              description="Only send automated WhatsApp marketing broadcasts to shoppers who have explicitly opted in."
              checked={Boolean(fields.opt_in_required)}
              onChange={(checked) => setFields({ ...fields, opt_in_required: checked })}
            />
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer">
              <CheckCircle2 className="h-4 w-4" /> {saving ? "Saving..." : "Save WhatsApp Settings"}
            </button>
          </div>
        </form>

        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Webhook Callback URL</h3>
            <p className="text-[11px] text-muted">Configure this URL + Meta App Secret + Verify Token in Meta App Dashboard → WhatsApp → Configuration for live Sent/Delivered/Read receipts.</p>
            <div className="flex items-center gap-1.5 rounded-xl border border-line bg-bg px-2.5 py-2 font-mono text-[10.5px] text-ink">
              <span className="truncate">
                {webhookUrl || "Save settings to generate your tenant webhook URL"}
              </span>
              <button
                type="button"
                disabled={!webhookUrl}
                onClick={() => {
                  if (!webhookUrl) return;
                  void navigator.clipboard?.writeText(webhookUrl);
                  notify.success("Webhook URL copied");
                }}
                className="shrink-0 text-muted hover:text-accent disabled:opacity-40 cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Send Test WhatsApp Message</h3>
            <input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+919876543210"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
            />
            <button
              type="button"
              disabled={testing || !testPhone.trim()}
              onClick={() => void sendTestMessage()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {testing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {testing ? "Dispatching..." : "Send Test Message"}
            </button>
          </div>
        </div>
      </div>

      {/* Synced Meta Templates */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-ink">Approved Meta Templates ({templates.length})</h3>
            <p className="text-xs text-muted">Sync your approved utility &amp; marketing templates from WhatsApp Manager.</p>
          </div>
          <button
            type="button"
            disabled={syncingTpl}
            onClick={() => void syncMetaTemplates()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingTpl ? "animate-spin" : ""}`} />
            Sync Meta Templates
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((t) => (
            <div key={t.id || t.name} className="rounded-xl border border-line bg-bg/40 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs font-bold text-ink">{t.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${t.status === "APPROVED" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
                  {t.status}
                </span>
              </div>
              <p className="text-[11px] text-muted">{t.category} · {t.language}</p>
            </div>
          ))}
          {templates.length === 0 ? (
            <p className="col-span-full py-6 text-center text-xs text-muted">No templates synced yet. Click &ldquo;Sync Meta Templates&rdquo; after saving credentials.</p>
          ) : null}
        </div>
      </div>

      {/* Delivery Log */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <h3 className="text-sm font-bold text-ink">WhatsApp Message Log</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase text-muted">
                <th className="py-2">Time</th>
                <th className="py-2">Phone</th>
                <th className="py-2">Template</th>
                <th className="py-2">Delivery Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {logs.map((l) => {
                const st = l.delivery_status || l.status || "sent";
                const failed = st === "failed" || st === "not_configured";
                return (
                  <tr key={l.id}>
                    <td className="py-2 text-muted">{new Date(l.created_at).toLocaleString("en-IN")}</td>
                    <td className="py-2 font-mono">{l.recipient || "—"}</td>
                    <td className="py-2">{l.template || "—"}</td>
                    <td className="py-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${failed ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>
                        {st}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {logs.length === 0 ? <tr><td colSpan={4} className="py-6 text-center text-muted">No WhatsApp messages logged yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

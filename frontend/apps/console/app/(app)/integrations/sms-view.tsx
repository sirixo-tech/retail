"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Info,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { SettingsToggleRow, notify } from "@selfx/ui";

interface DltTemplate {
  event: string;
  template_id: string;
  content: string;
}

interface SmsDeliveryLogRow {
  id: string;
  recipient?: string | null;
  provider?: string | null;
  template?: string | null;
  status?: string | null;
  delivery_status?: string | null;
  error_message?: string | null;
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

export function SmsIntegrationView() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("disconnected");
  const [fields, setFields] = useState({
    provider: "msg91",
    sender_header: "",
    dlt_entity_id: "",
    dlt_template_id: "",
    otp_template_id: "",
    route: "transactional",
    endpoint_url: "",
    account_sid: "",
    from_number: "",
    access_key: "",
    region: "ap-south-1",
  });
  const [apiKey, setApiKey] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [dltTemplates, setDltTemplates] = useState<DltTemplate[]>([
    { event: "customer.otp", template_id: "", content: "Your {#var#} verification code is {#var#}. Valid for 10 minutes." },
    { event: "order.placed", template_id: "", content: "Thank you for your order {#var#} at {#var#}. Total: Rs.{#var#}." },
    { event: "delivery.otp", template_id: "", content: "Your delivery verification code for order {#var#} is {#var#}." },
    { event: "po.po_created", template_id: "", content: "New Purchase Order {#var#} received. Review and confirm in Supplier Portal." },
  ]);
  const [testPhone, setTestPhone] = useState("");
  const [testMessage, setTestMessage] = useState("Retail SMS Gateway (TRAI DLT) integration is active.");
  const [logs, setLogs] = useState<SmsDeliveryLogRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, logRes] = await Promise.all([
        fetch("/api/v1/integrations/sms", { credentials: "include" }),
        fetch("/api/v1/integrations/sms/delivery-logs", { credentials: "include" }),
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
          provider: String(cfgFields.provider ?? cfgFields.gateway ?? "msg91"),
          sender_header: String(cfgFields.sender_header ?? cfgFields.sender_id ?? ""),
          dlt_entity_id: String(cfgFields.dlt_entity_id ?? ""),
          dlt_template_id: String(cfgFields.dlt_template_id ?? ""),
          otp_template_id: String(cfgFields.otp_template_id ?? ""),
          route: String(cfgFields.route ?? "transactional"),
          endpoint_url: String(cfgFields.endpoint_url ?? cfgFields.custom_url ?? ""),
          account_sid: String(cfgFields.account_sid ?? ""),
          from_number: String(cfgFields.from_number ?? cfgFields.from ?? ""),
          access_key: String(cfgFields.access_key ?? ""),
          region: String(cfgFields.region ?? "ap-south-1"),
        }));
        if (Array.isArray(cfg.templates) && cfg.templates.length > 0) {
          setDltTemplates(cfg.templates as DltTemplate[]);
        }
        const secretKeys = Array.isArray(cfg.secret_keys) ? (cfg.secret_keys as string[]) : [];
        setApiKey(secretKeys.includes("api_key") ? "••••••••••••••••" : "");
        setSecretAccessKey(secretKeys.includes("secret_access_key") || secretKeys.includes("secret") ? "••••••••••••••••" : "");
      }
      if (logRes.ok) setLogs((await logRes.json()).data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Live GSM-7 vs Unicode UCS-2 character & segment counter
  const segmentInfo = useMemo(() => {
    const isUnicode = /[^\u0000-\u007F]/.test(testMessage);
    const len = testMessage.length;
    const singleLimit = isUnicode ? 70 : 160;
    const multiLimit = isUnicode ? 67 : 153;
    const segments = len === 0 ? 0 : len <= singleLimit ? 1 : Math.ceil(len / multiLimit);
    return { encoding: isUnicode ? "Unicode (UCS-2)" : "GSM-7", len, segments, singleLimit };
  }, [testMessage]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const secrets: Record<string, string> = {};
      if (apiKey && !apiKey.includes("••")) {
        secrets.api_key = apiKey.trim();
      }
      if (secretAccessKey && !secretAccessKey.includes("••")) {
        secrets.secret_access_key = secretAccessKey.trim();
      }

      const res = await fetch("/api/v1/integrations/sms", {
        method: "PUT",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          enabled,
          fields: {
            provider: fields.provider,
            sender_header: fields.sender_header.trim().toUpperCase(),
            dlt_entity_id: fields.dlt_entity_id.trim(),
            dlt_template_id: fields.dlt_template_id.trim(),
            otp_template_id: fields.otp_template_id.trim(),
            route: fields.route,
            endpoint_url: fields.endpoint_url.trim(),
            account_sid: fields.account_sid.trim(),
            from_number: fields.from_number.trim(),
            access_key: fields.access_key.trim(),
            region: fields.region.trim() || "ap-south-1",
            enabled,
          },
          templates: dltTemplates,
          secrets,
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Failed to save SMS Gateway settings.");
        return;
      }
      notify.success("SMS Gateway (TRAI DLT) settings & templates saved.");
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function sendTestSms() {
    if (!testPhone.trim()) return;
    setTesting(true);
    try {
      const res = await fetch("/api/v1/integrations/sms/send-test", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ to: testPhone.trim(), message: testMessage }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Test SMS failed. Check your provider credentials and sender header.");
      } else {
        notify.success(b?.data?.message ?? "Test SMS dispatched!");
        void load();
      }
    } finally {
      setTesting(false);
    }
  }

  if (loading) return <div className="p-10 text-center text-xs text-muted">Loading SMS Gateway configuration...</div>;

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/integrations" className="grid size-9 place-items-center rounded-xl border border-line bg-surface text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600">
            <MessageSquare className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-ink">SMS Gateway (TRAI DLT India)</h1>
            <p className="text-xs text-muted">
              Connect your store&apos;s SMS gateway (MSG91, Fast2SMS, Twilio, SNS) for customer OTPs, order updates, delivery OTPs, and supplier PO alerts. When off, platform SMS is used as fallback if enabled.
            </p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${enabled ? "bg-emerald-50 text-emerald-700" : "bg-surface-muted text-muted"}`}>
          <span className={`size-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
          {enabled ? (status === "connected" ? "Connected" : "Enabled") : "Platform Fallback"}
        </span>
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-bg/50 px-4 py-3 text-xs text-muted">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
        <p>
          <strong className="text-ink">Tenant SMS Scope:</strong> Controls all <strong className="text-ink">Store ↔ Customer</strong> SMS (storefront login OTPs, order placed/status updates, delivery OTPs) and <strong className="text-ink">Store ↔ Supplier</strong> SMS (new PO alerts, quotation approvals, dispatch &amp; GRN updates). Platform-level admin &amp; staff OTPs remain managed by Super Admin.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <form onSubmit={save} className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-8">
          <div className="space-y-3 border-b border-line pb-4">
            <span className="block text-sm font-bold text-ink">Provider &amp; TRAI DLT Registration</span>
            <SettingsToggleRow
              compact
              title="Enable Custom SMS Gateway"
              description="Dispatch customer OTPs, order alerts, delivery OTPs, and supplier PO SMS through your own carrier credentials. Turn off to fall back to platform SMS."
              checked={enabled}
              onChange={setEnabled}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              SMS Provider
              <select
                value={fields.provider}
                onChange={(e) => setFields({ ...fields, provider: e.target.value })}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal"
              >
                <option value="msg91">MSG91 (India DLT Flow v5)</option>
                <option value="fast2sms">Fast2SMS (DLT / Quick Route)</option>
                <option value="twilio">Twilio Programmable SMS</option>
                <option value="sns">Amazon SNS (AWS SigV4)</option>
                <option value="custom_http">Custom HTTP / Webhook Gateway</option>
                <option value="log">Log Driver (Testing / Sandbox)</option>
              </select>
            </label>
            {fields.provider !== "sns" && fields.provider !== "log" ? (
              <label className="block text-xs font-semibold text-ink">
                {fields.provider === "twilio" ? "Twilio Auth Token (Encrypted)" : "API Auth Key (Encrypted)"}
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal"
                />
              </label>
            ) : fields.provider === "sns" ? (
              <label className="block text-xs font-semibold text-ink">
                AWS Region
                <input
                  value={fields.region}
                  onChange={(e) => setFields({ ...fields, region: e.target.value })}
                  placeholder="ap-south-1"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
                />
              </label>
            ) : (
              <div className="flex items-end pb-2 text-xs text-muted">
                Log driver records SMS payloads to server logs without hitting a carrier.
              </div>
            )}
          </div>

          {fields.provider === "twilio" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Twilio Account SID
                <input
                  value={fields.account_sid}
                  onChange={(e) => setFields({ ...fields, account_sid: e.target.value })}
                  placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Twilio From Number (E.164)
                <input
                  value={fields.from_number}
                  onChange={(e) => setFields({ ...fields, from_number: e.target.value })}
                  placeholder="+15005550006"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
                />
              </label>
            </div>
          ) : null}

          {fields.provider === "sns" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                AWS Access Key ID
                <input
                  value={fields.access_key}
                  onChange={(e) => setFields({ ...fields, access_key: e.target.value })}
                  placeholder="AKIA..."
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                AWS Secret Access Key (Encrypted)
                <input
                  type="password"
                  value={secretAccessKey}
                  onChange={(e) => setSecretAccessKey(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal"
                />
              </label>
            </div>
          ) : null}

          {fields.provider === "custom_http" ? (
            <label className="block text-xs font-semibold text-ink">
              Custom HTTP SMS Endpoint URL
              <input
                type="url"
                value={fields.endpoint_url}
                onChange={(e) => setFields({ ...fields, endpoint_url: e.target.value })}
                placeholder="https://sms.yourcarrier.com/api/v1/send"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
              />
            </label>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              DLT Sender Header (6 Characters)
              <input
                maxLength={6}
                value={fields.sender_header}
                onChange={(e) => setFields({ ...fields, sender_header: e.target.value.toUpperCase() })}
                placeholder="SELFXR"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs uppercase"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              TRAI Principal Entity ID (PE ID)
              <input
                value={fields.dlt_entity_id}
                onChange={(e) => setFields({ ...fields, dlt_entity_id: e.target.value })}
                placeholder="1701159876543210987"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Default DLT Template ID
              <input
                value={fields.dlt_template_id}
                onChange={(e) => setFields({ ...fields, dlt_template_id: e.target.value })}
                placeholder="1707169000000000001"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              OTP DLT Template ID
              <input
                value={fields.otp_template_id}
                onChange={(e) => setFields({ ...fields, otp_template_id: e.target.value })}
                placeholder="1707169000000000002"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs"
              />
            </label>
          </div>

          {/* TRAI DLT Template Mapping */}
          <div className="space-y-3 border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Registered DLT Templates</h3>
              <button
                type="button"
                onClick={() => setDltTemplates((t) => [...t, { event: "custom.alert", template_id: "", content: "" }])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Add Template
              </button>
            </div>
            {dltTemplates.map((tpl, idx) => (
              <div key={idx} className="space-y-2 rounded-xl border border-line bg-bg/40 p-3">
                <div className="grid gap-2 sm:grid-cols-12">
                  <input
                    value={tpl.event}
                    onChange={(e) => setDltTemplates((arr) => arr.map((x, i) => (i === idx ? { ...x, event: e.target.value } : x)))}
                    placeholder="Event key (e.g. order.placed)"
                    className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs sm:col-span-5"
                  />
                  <input
                    value={tpl.template_id}
                    onChange={(e) => setDltTemplates((arr) => arr.map((x, i) => (i === idx ? { ...x, template_id: e.target.value } : x)))}
                    placeholder="19-digit DLT Template ID"
                    className="h-8 rounded-lg border border-line bg-surface px-2.5 font-mono text-xs sm:col-span-6"
                  />
                  <button
                    type="button"
                    onClick={() => setDltTemplates((arr) => arr.filter((_, i) => i !== idx))}
                    className="grid h-8 place-items-center rounded-lg text-muted hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <input
                  value={tpl.content}
                  onChange={(e) => setDltTemplates((arr) => arr.map((x, i) => (i === idx ? { ...x, content: e.target.value } : x)))}
                  placeholder="Exact DLT-approved content with {#var#} placeholders"
                  className="h-8 w-full rounded-lg border border-line bg-surface px-2.5 text-xs"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer">
              <CheckCircle2 className="h-4 w-4" /> {saving ? "Saving..." : "Save SMS Settings"}
            </button>
          </div>
        </form>

        {/* Right Column: Live Segment Counter + Test SMS */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Send Test SMS</h3>
            <input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+919876543210"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
            />
            <textarea
              rows={3}
              value={testMessage}
              onChange={(e) => setTestMessage(e.target.value)}
              className="w-full rounded-xl border border-line bg-surface p-2.5 text-xs text-ink"
            />
            <div className="flex items-center justify-between rounded-lg bg-bg/60 px-3 py-1.5 text-[11px] text-muted">
              <span>{segmentInfo.encoding}</span>
              <span><strong>{segmentInfo.len}</strong> chars · <strong>{segmentInfo.segments}</strong> segment(s)</span>
            </div>
            <button
              type="button"
              disabled={testing || !testPhone.trim()}
              onClick={() => void sendTestSms()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-accent text-xs font-semibold text-accent-ink disabled:opacity-50 cursor-pointer"
            >
              {testing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {testing ? "Sending..." : "Send Test SMS"}
            </button>
          </div>
        </div>
      </div>

      {/* DLR Log */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <h3 className="text-sm font-bold text-ink">SMS Delivery Reports (DLR)</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase text-muted">
                <th className="py-2">Time</th>
                <th className="py-2">Recipient</th>
                <th className="py-2">Event / Template</th>
                <th className="py-2">Status</th>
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
              {logs.length === 0 ? <tr><td colSpan={4} className="py-6 text-center text-muted">No SMS logs yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

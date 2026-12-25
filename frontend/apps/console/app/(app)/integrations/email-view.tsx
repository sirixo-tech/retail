"use client";

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SettingsToggleRow, notify } from "@selfx/ui";

const EMAIL_PRESETS = [
  { id: "smtp", label: "Custom SMTP", host: "", port: "587", encryption: "tls" },
  { id: "gmail", label: "Google Workspace / Gmail", host: "smtp.gmail.com", port: "587", encryption: "tls" },
  { id: "zoho", label: "Zoho Mail", host: "smtp.zoho.in", port: "587", encryption: "tls" },
  { id: "ses", label: "Amazon SES", host: "email-smtp.ap-south-1.amazonaws.com", port: "587", encryption: "tls" },
  { id: "resend", label: "Resend SMTP", host: "smtp.resend.com", port: "587", encryption: "tls" },
  { id: "postmark", label: "Postmark", host: "smtp.postmarkapp.com", port: "587", encryption: "tls" },
  { id: "sendgrid", label: "SendGrid", host: "smtp.sendgrid.net", port: "587", encryption: "tls" },
] as const;

interface DeliveryLogRow {
  id: string;
  recipient?: string | null;
  template?: string | null;
  status?: string | null;
  delivery_status?: string | null;
  error_message?: string | null;
  created_at: string;
}

interface SuppressionRow {
  id: string;
  email: string;
  reason: string;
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

export function EmailIntegrationView() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("not_configured");
  const [preset, setPreset] = useState("smtp");
  const [fields, setFields] = useState({
    driver: "smtp",
    host: "",
    port: "587",
    encryption: "tls",
    username: "",
    from_name: "",
    from_email: "",
    reply_to: "",
  });
  const [password, setPassword] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [logs, setLogs] = useState<DeliveryLogRow[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, logRes, supRes] = await Promise.all([
        fetch("/api/v1/integrations/email", { credentials: "include" }),
        fetch("/api/v1/integrations/email/delivery-logs", { credentials: "include" }),
        fetch("/api/v1/integrations/email/suppressions", { credentials: "include" }),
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
        setStatus(String(cfg.status || "not_configured"));
        setFields((f) => ({
          ...f,
          driver: String(cfgFields.driver ?? cfgFields.provider ?? f.driver ?? "smtp"),
          host: String(cfgFields.host ?? ""),
          port: String(cfgFields.port ?? "587"),
          encryption: String(cfgFields.encryption ?? "tls"),
          username: String(cfgFields.username ?? ""),
          from_name: String(cfgFields.from_name ?? ""),
          from_email: String(cfgFields.from_email ?? cfgFields.from_address ?? ""),
          reply_to: String(cfgFields.reply_to ?? ""),
        }));
        setPreset(String(cfgFields.provider_preset || "smtp"));
        const secretKeys = Array.isArray(cfg.secret_keys) ? (cfg.secret_keys as string[]) : [];
        const storedPass = secretKeys.includes("password") || secretKeys.includes("api_key");
        setHasPassword(storedPass);
        setPassword(storedPass ? "••••••••••••••••" : "");
      }
      if (logRes.ok) setLogs((await logRes.json()).data || []);
      if (supRes.ok) setSuppressions((await supRes.json()).data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function applyPreset(id: string) {
    setPreset(id);
    const p = EMAIL_PRESETS.find((x) => x.id === id);
    if (p && p.host) {
      setFields((f) => ({ ...f, host: p.host, port: p.port, encryption: p.encryption }));
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanFromEmail = fields.from_email.trim();
      const res = await fetch("/api/v1/integrations/email", {
        method: "PUT",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          enabled,
          fields: {
            driver: fields.driver || "smtp",
            host: fields.host.trim(),
            port: String(fields.port || "587").trim(),
            encryption: fields.encryption || "tls",
            username: fields.username.trim(),
            from_name: fields.from_name.trim(),
            from_email: cleanFromEmail,
            reply_to: fields.reply_to.trim(),
            provider_preset: preset,
            enabled,
          },
          secrets: password && !password.includes("••") ? { password } : {},
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Failed to save Email configuration.");
        return;
      }
      notify.success("Email (SMTP / Transactional) settings saved & credentials encrypted.");
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function sendTestEmail() {
    if (!testTo.trim()) return;
    setTesting(true);
    try {
      const res = await fetch("/api/v1/integrations/email/send-test", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ to: testTo.trim() }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(b?.error?.message ?? "Test email failed. Verify your SMTP host, port, and credentials.");
      } else {
        notify.success(b?.data?.message ?? "Test email sent!");
        void load();
      }
    } finally {
      setTesting(false);
    }
  }

  const domain = fields.from_email.includes("@") ? fields.from_email.split("@")[1] : "yourdomain.com";
  const checklist = [
    { label: "SMTP Host & Port configured", done: Boolean(fields.host && fields.port) },
    { label: "Authentication credentials saved (encrypted)", done: Boolean(fields.username && (hasPassword || (password && !password.includes("••")))) },
    { label: "Sender From Name & Email set", done: Boolean(fields.from_name && fields.from_email) },
    { label: "Integration enabled for invoices, POs & storefront", done: enabled },
  ];

  if (loading) return <div className="p-10 text-center text-xs text-muted">Loading Email configuration...</div>;

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/integrations" className="grid size-9 place-items-center rounded-xl border border-line bg-surface text-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
            <Mail className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-ink">Email (SMTP &amp; Transactional)</h1>
            <p className="text-xs text-muted">Powers store ↔ supplier POs, customer invoices, and online store order emails.</p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${enabled ? "bg-emerald-50 text-emerald-700" : "bg-surface-muted text-muted"}`}>
          <span className={`size-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-slate-400"}`} />
          {enabled ? (status === "connected" ? "Connected" : "Enabled") : "Inactive"}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <form onSubmit={save} className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-8">
          <div className="space-y-3 border-b border-line pb-4">
            <span className="block text-sm font-bold text-ink">Provider &amp; SMTP Credentials</span>
            <SettingsToggleRow
              compact
              title="Enable Custom Email Provider"
              description="Route store transactional emails through your configured SMTP or email API credentials instead of platform mail."
              checked={enabled}
              onChange={setEnabled}
            />
          </div>

          {/* Provider Presets */}
          <div>
            <p className="mb-2 text-xs font-semibold text-muted">Quick Provider Preset</p>
            <div className="flex flex-wrap gap-1.5">
              {EMAIL_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    preset === p.id ? "border-accent bg-accent-soft text-accent" : "border-line bg-bg/40 text-ink hover:border-accent/40"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-ink sm:col-span-2">
              SMTP Host
              <input required value={fields.host} onChange={(e) => setFields({ ...fields, host: e.target.value })} placeholder="smtp.resend.com" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Port
              <input required value={fields.port} onChange={(e) => setFields({ ...fields, port: e.target.value })} placeholder="587" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-ink">
              Encryption
              <select value={fields.encryption} onChange={(e) => setFields({ ...fields, encryption: e.target.value })} className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal">
                <option value="tls">STARTTLS (587)</option>
                <option value="ssl">SSL/TLS (465)</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Username / API User
              <input value={fields.username} onChange={(e) => setFields({ ...fields, username: e.target.value })} placeholder="resend or user@domain.com" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Password / API Key (Encrypted)
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-ink">
              From Name
              <input required value={fields.from_name} onChange={(e) => setFields({ ...fields, from_name: e.target.value })} placeholder="Mehta Retail Store" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              From Email
              <input type="email" required value={fields.from_email} onChange={(e) => setFields({ ...fields, from_email: e.target.value })} placeholder="orders@yourdomain.com" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Reply-To Email (Optional)
              <input type="email" value={fields.reply_to} onChange={(e) => setFields({ ...fields, reply_to: e.target.value })} placeholder="support@yourdomain.com" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal" />
            </label>
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer">
              <CheckCircle2 className="h-4 w-4" /> {saving ? "Saving..." : "Save Email Settings"}
            </button>
          </div>
        </form>

        {/* Right Column: Setup Checklist + Domain Verification + Test Email */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Setup Checklist</h3>
            {checklist.map((c) => (
              <div key={c.label} className="flex items-center gap-2 text-xs">
                <CheckCircle2 className={`h-4 w-4 shrink-0 ${c.done ? "text-emerald-600" : "text-slate-300"}`} />
                <span className={c.done ? "text-ink font-medium" : "text-muted"}>{c.label}</span>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted">
              <ShieldCheck className="h-4 w-4 text-accent" /> Domain Authentication ({domain})
            </h3>
            <div className="space-y-2 text-[11px] text-muted">
              <p><strong>SPF (TXT):</strong> <code className="rounded bg-bg px-1">v=spf1 include:{fields.host || "smtp.provider.com"} ~all</code></p>
              <p><strong>DKIM (CNAME/TXT):</strong> Add provider DKIM selector key in DNS to prevent spam folder placement.</p>
              <p><strong>DMARC (TXT):</strong> <code className="rounded bg-bg px-1">_dmarc.{domain} → v=DMARC1; p=quarantine;</code></p>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted">Send Test Email</h3>
            <input
              type="email"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="recipient@example.com"
              className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink"
            />
            <button
              type="button"
              disabled={testing || !testTo.trim()}
              onClick={() => void sendTestEmail()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-accent text-xs font-semibold text-accent-ink disabled:opacity-50 cursor-pointer"
            >
              {testing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              {testing ? "Sending..." : "Send Authenticated Test Email"}
            </button>
          </div>
        </div>
      </div>

      {/* Delivery Log & Bounce Suppressions */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-8">
          <h3 className="text-sm font-bold text-ink">Recent Email Delivery Log</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase text-muted">
                  <th className="py-2">Time</th>
                  <th className="py-2">Recipient</th>
                  <th className="py-2">Template</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {logs.map((l) => {
                  const st = l.delivery_status || l.status || "sent";
                  const failed = st === "failed" || st === "not_configured" || st === "suppressed";
                  return (
                    <tr key={l.id}>
                      <td className="py-2 text-muted">{new Date(l.created_at).toLocaleString("en-IN")}</td>
                      <td className="py-2 font-medium text-ink">{l.recipient || "—"}</td>
                      <td className="py-2">{l.template || "—"}</td>
                      <td className="py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${failed ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>
                          {st}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {logs.length === 0 ? <tr><td colSpan={4} className="py-6 text-center text-muted">No email logs yet.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-4">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Bounce Suppressions ({suppressions.length})
          </h3>
          <div className="mt-3 space-y-2 text-xs">
            {suppressions.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-lg border border-line bg-bg/40 px-3 py-2">
                <span className="truncate font-medium text-ink">{s.email}</span>
                <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700">{s.reason}</span>
              </div>
            ))}
            {suppressions.length === 0 ? <p className="py-6 text-center text-muted">No bounced addresses.</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

import {
  ErrorStateBanner,
  FieldError,
  HeaderKpiChips,
  focusFirstInvalidField,
  mapServerValidationErrors,
  notify,
  type FieldErrors,
} from "@selfx/ui";
import { CheckCircle2, ExternalLink, Info, KeyRound, Shield, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, extractApiError } from "../../lib/api";
import { AdminPageHeader, AdminSaveBar } from "../admin-ui";

interface GoogleAuthConfig {
  web_client_id: string;
  android_client_id: string;
  ios_client_id: string;
  staff_web_client_id: string;
  enable_customers: boolean;
  one_tap_enabled: boolean;
  enable_staff: boolean;
}

const EMPTY: GoogleAuthConfig = {
  web_client_id: "",
  android_client_id: "",
  ios_client_id: "",
  staff_web_client_id: "",
  enable_customers: false,
  one_tap_enabled: false,
  enable_staff: false,
};

export default function SuperAdminGoogleLoginPage() {
  const [form, setForm] = useState<GoogleAuthConfig>(EMPTY);
  const [savedJson, setSavedJson] = useState(JSON.stringify(EMPTY));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<{ data?: GoogleAuthConfig }>("/api/v1/platform/google-auth");
      const next = { ...EMPTY, ...(res?.data ?? {}) };
      setForm(next);
      setSavedJson(JSON.stringify(next));
    } catch (e: unknown) {
      setLoadError(extractApiError(e, "Failed to load Google login settings."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = JSON.stringify(form) !== savedJson;
  const step1Done = form.web_client_id.trim().length > 0;
  const step2Done = form.enable_customers || form.enable_staff;
  const completedSteps = (step1Done ? 1 : 0) + (step2Done ? 1 : 0);

  const handleSave = useCallback(async () => {
    const errors: FieldErrors = {};
    if (form.enable_customers && !form.web_client_id.trim()) {
      errors.web_client_id = "Google Web Client ID is required before enabling customer sign-in.";
    } else if (form.enable_staff && !form.web_client_id.trim() && !form.staff_web_client_id.trim()) {
      errors.web_client_id = "Google Web Client ID (or a Staff Web Client ID override) is required before enabling staff sign-in.";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalidField(errors);
      return;
    }

    setSaving(true);
    try {
      const res = await api<{ data?: GoogleAuthConfig }>("/api/v1/platform/google-auth", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      const updated = { ...EMPTY, ...(res?.data ?? form) };
      setForm(updated);
      setSavedJson(JSON.stringify(updated));
      notify.ok("Google login settings saved.");
    } catch (e: unknown) {
      setFieldErrors(mapServerValidationErrors(e, "Could not save Google login settings."));
    } finally {
      setSaving(false);
    }
  }, [form]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-16">
      <AdminPageHeader
        icon={KeyRound}
        iconClass="bg-accent text-accent-ink"
        title="Google login"
        subtitle="Configure Continue with Google and One Tap auto sign-in for storefront guests and store staff / owners."
        pills={
          <HeaderKpiChips
            chips={[
              {
                label: form.enable_customers ? "Customers live" : "Customers off",
                value: form.enable_customers ? "ON" : "OFF",
                tone: form.enable_customers ? "ok" : "neutral",
              },
              ...(form.enable_customers
                ? [
                    {
                      label: form.one_tap_enabled ? "One Tap on" : "One Tap off",
                      value: form.one_tap_enabled ? "AUTO" : "OFF",
                      tone: form.one_tap_enabled ? ("ok" as const) : ("neutral" as const),
                    },
                  ]
                : []),
              {
                label: form.enable_staff ? "Staff live" : "Staff off",
                value: form.enable_staff ? "ON" : "OFF",
                tone: form.enable_staff ? "ok" : "neutral",
              },
            ]}
          />
        }
      />

      {loadError && (
        <ErrorStateBanner
          title="Could not load Google login settings"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {/* Setup Checklist matching Image 4 */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/50 p-4 dark:border-amber-900/60 dark:bg-amber-950/25">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-semibold text-ink">Finish Google login setup</p>
          <span className="text-xs font-semibold text-muted tabular-nums">{completedSteps} of 2 done</span>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
              step1Done
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-line bg-surface text-muted"
            }`}
          >
            {step1Done ? <CheckCircle2 size={13} /> : <span className="text-[11px] font-semibold">1</span>}
            Add your Google Web client ID
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
              step2Done
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "border-line bg-surface text-muted"
            }`}
          >
            {step2Done ? <CheckCircle2 size={13} /> : <span className="text-[11px] font-semibold">2</span>}
            Enable customers and/or staff
          </span>
        </div>
      </div>

      {/* Google Cloud Console Info Banner */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200/80 bg-sky-50/60 px-4 py-3 text-xs text-ink dark:border-sky-900/60 dark:bg-sky-950/30">
        <Info size={15} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <p className="leading-relaxed text-muted">
          Create an OAuth 2.0 Web client in Google Cloud and add your authorized origins. Staff sign-in links{" "}
          <strong className="text-ink">existing active users only</strong> (no auto-signup).{" "}
          <a
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-accent-strong hover:underline"
          >
            Open Google Cloud Console <ExternalLink size={11} />
          </a>
        </p>
      </div>

      {/* Card 1: Shared Credentials & Customers */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
        <div className="flex items-start gap-3 border-b border-line pb-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-muted text-muted">
            <KeyRound size={16} />
          </div>
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Shared credentials &amp; customers</h2>
            <p className="text-xs text-muted">
              One Web client ID covers browser Google Identity Services and server-side ID-token verification.
            </p>
          </div>
        </div>

        <div className="space-y-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Credentials</p>

          <div>
            <label htmlFor="web_client_id" className="block text-xs font-semibold text-ink">
              Google Web client ID
            </label>
            <input
              id="web_client_id"
              name="web_client_id"
              type="text"
              value={form.web_client_id}
              onChange={(e) => {
                setForm({ ...form, web_client_id: e.target.value });
                setFieldErrors((p) => ({ ...p, web_client_id: "" }));
              }}
              placeholder="1234567890-abc.apps.googleusercontent.com"
              className={`mt-1 h-10 w-full rounded-xl border bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent ${
                fieldErrors.web_client_id ? "border-rose-400" : "border-line"
              }`}
            />
            <FieldError message={fieldErrors.web_client_id} />
            <p className="mt-1 text-[11px] text-faint">
              Required for customer login. Also used for staff unless you set a staff override below.
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor="android_client_id" className="block text-xs font-semibold text-ink">
                Android client ID (optional)
              </label>
              <input
                id="android_client_id"
                name="android_client_id"
                type="text"
                value={form.android_client_id}
                onChange={(e) => setForm({ ...form, android_client_id: e.target.value })}
                placeholder="1234567890-android.apps.googleusercontent.com"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12px] text-ink outline-none focus:border-accent"
              />
            </div>
            <div>
              <label htmlFor="ios_client_id" className="block text-xs font-semibold text-ink">
                iOS client ID (optional)
              </label>
              <input
                id="ios_client_id"
                name="ios_client_id"
                type="text"
                value={form.ios_client_id}
                onChange={(e) => setForm({ ...form, ios_client_id: e.target.value })}
                placeholder="1234567890-ios.apps.googleusercontent.com"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12px] text-ink outline-none focus:border-accent"
              />
            </div>
          </div>

          <div className="pt-2 space-y-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Customers</p>
            <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 p-3.5">
              <div>
                <p className="text-[13px] font-semibold text-ink">Enable Google sign-in for customers</p>
                <p className="text-[11.5px] text-muted">
                  Shows Continue with Google on store and organization customer login pages.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.enable_customers}
                aria-label="Enable Google sign-in for customers"
                onClick={() =>
                  setForm({
                    ...form,
                    enable_customers: !form.enable_customers,
                    one_tap_enabled: !form.enable_customers ? form.one_tap_enabled : false,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  form.enable_customers ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    form.enable_customers ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 p-3.5">
              <div>
                <p className="text-[13px] font-semibold text-ink">Google One Tap / auto sign-in</p>
                <p className="text-[11.5px] text-muted">
                  Prompt returning guests who already use Google on this site to sign in automatically. Turn off if you only want the Continue with Google button.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!form.enable_customers}
                aria-checked={form.one_tap_enabled}
                aria-label="Google One Tap auto sign-in"
                onClick={() => setForm({ ...form, one_tap_enabled: !form.one_tap_enabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  !form.enable_customers
                    ? "cursor-not-allowed opacity-45 bg-slate-300 dark:bg-slate-700"
                    : form.one_tap_enabled
                      ? "cursor-pointer bg-emerald-500"
                      : "cursor-pointer bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                    form.one_tap_enabled ? "translate-x-5.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Card 2: Staff & Owners */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
        <div className="flex items-start gap-3 border-b border-line pb-3.5">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-muted text-muted">
            <Users size={16} />
          </div>
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Staff &amp; owners</h2>
            <p className="text-xs text-muted">
              Continue with Google on <code className="font-mono">/login</code> and{" "}
              <code className="font-mono">POST /api/v1/auth/google/verify</code>. Only existing active users (matching verified Google email) can sign in.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 p-3.5">
          <div>
            <p className="text-[13px] font-semibold text-ink">Enable Google sign-in for staff</p>
            <p className="text-[11.5px] text-muted">
              Shows Continue with Google on platform &amp; tenant staff login pages.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.enable_staff}
            aria-label="Enable Google sign-in for staff"
            onClick={() => setForm({ ...form, enable_staff: !form.enable_staff })}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
              form.enable_staff ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
            }`}
          >
            <span
              className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                form.enable_staff ? "translate-x-5.5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>

        <div>
          <label htmlFor="staff_web_client_id" className="block text-xs font-semibold text-ink">
            Staff Web client ID override
          </label>
          <input
            id="staff_web_client_id"
            name="staff_web_client_id"
            type="text"
            value={form.staff_web_client_id}
            onChange={(e) => setForm({ ...form, staff_web_client_id: e.target.value })}
            placeholder="Leave blank to share the Web client ID"
            className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent"
          />
          <p className="mt-1 text-[11px] text-faint">
            Leave blank to reuse the shared Web client ID above. Only set this if staff tokens must use a separate OAuth client.
          </p>
        </div>
      </section>

      <AdminSaveBar
        icon={Shield}
        title="Google login"
        subtitle="All changes saved"
        dirty={dirty}
        saving={saving}
        label="Save Settings"
        onClick={() => void handleSave()}
      />
    </div>
  );
}

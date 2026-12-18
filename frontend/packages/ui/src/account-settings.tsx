"use client";

import {
  AlertTriangle,
  Building2,
  Check,
  KeyRound,
  Lock,
  ShieldCheck,
  Smartphone,
  Upload,
  UserRound,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Profile = {
  name?: string;
  email?: string;
  phone?: string | null;
  two_factor_enabled?: boolean;
  must_enable_two_factor?: boolean;
  logo_url?: string | null;
  created_at?: string | null;
};

async function csrf(): Promise<string> {
  const row = document.cookie.split("; ").find((item) => item.startsWith("XSRF-TOKEN="));
  return decodeURIComponent(row?.slice("XSRF-TOKEN=".length) ?? "");
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  headers.set("X-XSRF-TOKEN", await csrf());
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(path, { ...init, credentials: "include", headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error?.message || "That request could not be completed.");
  }
  return body as T;
}

const SECTIONS = [
  { id: "acc-overview", label: "Overview" },
  { id: "acc-profile", label: "Profile" },
  { id: "acc-mobile", label: "Mobile" },
  { id: "acc-password", label: "Password" },
  { id: "acc-twofactor", label: "Two-factor" },
  { id: "acc-access", label: "Workplaces" },
] as const;

export function AccountSettings({
  title = "Account Settings",
  subtitle = "Manage your sign-in details, security, and workplace access.",
  roleLabel = "Account member",
}: {
  title?: string;
  subtitle?: string;
  roleLabel?: string;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [editingMobile, setEditingMobile] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [setup, setSetup] = useState<{ secret: string; qr_svg: string } | null>(null);
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const [deletePassword, setDeletePassword] = useState("");
  const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
  const [activeNav, setActiveNav] = useState<string>("acc-overview");

  useEffect(() => {
    void call<{ data: Profile }>("/api/v1/auth/me")
      .then((body) => {
        setProfile(body.data);
        setName(body.data.name ?? "");
        setEmail(body.data.email ?? "");
        setPhone(body.data.phone ?? "");
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  function flash(text: string) {
    setNotice(text);
    setError(null);
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = await call<{ data: Profile }>("/api/v1/auth/account", {
        method: "PUT",
        body: JSON.stringify({ name, email, phone }),
      });
      setProfile(body.data);
      flash("Profile details saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the profile.");
    } finally {
      setBusy(false);
    }
  }

  async function saveMobile(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = await call<{ data: Profile }>("/api/v1/auth/account", {
        method: "PUT",
        body: JSON.stringify({ name, email, phone }),
      });
      setProfile(body.data);
      setEditingMobile(false);
      flash("Mobile number updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update mobile number.");
    } finally {
      setBusy(false);
    }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (confirmPassword && nextPassword !== confirmPassword) {
      setError("New password and confirmation password do not match.");
      return;
    }
    setBusy(true);
    try {
      await call("/api/v1/auth/password", {
        method: "POST",
        body: JSON.stringify({ current_password: currentPassword, password: nextPassword }),
      });
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
      flash("Password updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the password.");
    } finally {
      setBusy(false);
    }
  }

  async function startTwoFactor() {
    setBusy(true);
    setRecovery(null);
    try {
      const body = await call<{ data: { secret: string; qr_svg: string } }>("/api/v1/auth/two-factor/begin", {
        method: "POST",
        body: "{}",
      });
      setSetup(body.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start authenticator setup.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmTwoFactor(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = await call<{ data: { recovery_codes: string[]; profile: Profile } }>(
        "/api/v1/auth/two-factor/confirm",
        {
          method: "POST",
          body: JSON.stringify({ code }),
        },
      );
      setRecovery(body.data.recovery_codes);
      setProfile(body.data.profile);
      setSetup(null);
      setCode("");
      flash("Two-factor authentication is on. Store the recovery codes safely.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That code did not match.");
    } finally {
      setBusy(false);
    }
  }

  async function disableTwoFactor(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = await call<{ data: Profile }>("/api/v1/auth/two-factor/disable", {
        method: "POST",
        body: JSON.stringify({ current_password: disablePassword, code: disableCode }),
      });
      setProfile(body.data);
      setDisablePassword("");
      setDisableCode("");
      setRecovery(null);
      flash("Two-factor authentication turned off.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not turn off two-factor authentication.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadLogo(file: File) {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("logo", file);
      const body = await call<{ data: { url?: string; profile?: Profile } }>("/api/v1/auth/logo", {
        method: "POST",
        body: form,
      });
      setProfile((current) => ({
        ...(body.data.profile ?? current),
        logo_url: body.data.url ?? body.data.profile?.logo_url,
      }));
      if (body.data.url) {
        window.localStorage.setItem("selfx.logo", body.data.url);
        window.dispatchEvent(new CustomEvent("selfx-logo-changed", { detail: body.data.url }));
      }
      flash("Logo updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the logo.");
    } finally {
      setBusy(false);
    }
  }

  async function disableAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await call("/api/v1/auth/account/disable", {
        method: "POST",
        body: JSON.stringify({ current_password: deletePassword }),
      });
      window.location.href = "/login";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disable the account.");
      setBusy(false);
    }
  }

  const jumpTo = (id: string) => {
    setActiveNav(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const hasEmail = Boolean(profile?.email?.trim());
  const hasPhone = Boolean(profile?.phone?.trim());
  const has2fa = Boolean(profile?.two_factor_enabled);
  const readyCount = [hasEmail, hasPhone, has2fa].filter(Boolean).length;
  const initials = (name || profile?.name || "A")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      {/* Header (Image 10) */}
      <div className="flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-xs">
          <UserRound size={22} />
        </div>
        <div className="min-w-0 space-y-2">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-0.5 text-[14px] text-muted">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-0.5 text-[12px] font-semibold text-indigo-700">
              {roleLabel}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-0.5 text-[12px] font-semibold ${
                has2fa
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-line bg-surface text-muted"
              }`}
            >
              2FA {has2fa ? "on" : "off"}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-3 py-0.5 text-[12px] font-semibold ${
                hasPhone
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              {hasPhone ? profile?.phone : "No phone"}
            </span>
          </div>
        </div>
      </div>

      {/* Mandatory 2FA / Notices */}
      {profile?.must_enable_two_factor ? (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[13.5px] font-medium text-amber-900">
          <AlertTriangle size={18} className="shrink-0 text-amber-600" />
          <span>The platform requires an authenticator code before this login is fully protected. Turn it on below.</span>
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13.5px] font-semibold text-emerald-800">
          <Check size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}
      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13.5px] font-semibold text-rose-800">
          {error}
        </div>
      ) : null}

      {/* Security Checklist Banner (Image 10) */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/40 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13.5px] font-semibold text-ink">Security checklist</p>
          <span className="text-[12.5px] font-medium text-muted">{readyCount} of 3 ready</span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {[
            { num: 1, label: "Email on file", done: hasEmail },
            { num: 2, label: "Verified mobile number", done: hasPhone },
            { num: 3, label: "Two-factor authentication", done: has2fa },
          ].map((item) => (
            <div
              key={item.num}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5"
            >
              {item.done ? (
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                  <Check size={13} />
                </span>
              ) : (
                <span className="grid size-6 shrink-0 place-items-center rounded-full border border-line bg-bg text-[12px] font-semibold text-muted">
                  {item.num}
                </span>
              )}
              <span className="text-[13px] font-medium text-ink">{item.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 2-Column Workspace: Sticky "ON THIS PAGE" + Stacked Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[200px_1fr] items-start">
        {/* Left Sticky Nav */}
        <aside className="rounded-2xl border border-line bg-surface p-2.5 shadow-2xs lg:sticky lg:top-16">
          <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            On this page
          </p>
          <nav className="mt-1 space-y-0.5">
            {SECTIONS.map((s) => {
              const active = activeNav === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => jumpTo(s.id)}
                  className={`flex w-full cursor-pointer items-center rounded-xl px-3 py-2 text-left text-[13.5px] transition ${
                    active
                      ? "bg-accent-soft font-semibold text-accent"
                      : "font-medium text-muted hover:bg-bg hover:text-ink"
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Form Cards */}
        <div className="space-y-5">
          {/* Card 1: Account overview */}
          <section id="acc-overview" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                <UserRound size={17} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Account overview</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  A quick look at how you sign in and your active credentials.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                {profile?.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={profile.logo_url}
                    alt=""
                    className="size-14 rounded-2xl border border-line bg-bg object-contain p-1"
                  />
                ) : (
                  <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-accent-soft text-[17px] font-semibold text-accent">
                    {initials}
                  </span>
                )}
                <div>
                  <p className="text-[17px] font-semibold text-ink">{name || profile?.name || "Account user"}</p>
                  <p className="text-[13px] text-muted">{roleLabel}</p>
                </div>
              </div>

              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg">
                <Upload size={14} className="text-muted" />
                <span>Upload logo</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadLogo(file);
                  }}
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Sign-in</p>
                <p className="text-[13.5px] font-semibold text-ink break-all">
                  {profile?.email || email || "No email added"}
                </p>
                <p className="text-[12.5px] text-muted">
                  {hasPhone ? profile?.phone : "No mobile number yet"}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-bg/50 p-4 space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Security</p>
                <p className="text-[13.5px] font-semibold text-ink">
                  {has2fa ? "Authenticator active" : "Password sign-in"}
                </p>
                <p className="text-[12.5px] text-muted">
                  {has2fa ? "Protected with 6-digit TOTP codes" : "Turn on two-factor below for extra security"}
                </p>
              </div>
            </div>
          </section>

          {/* Card 2: Profile Information */}
          <form
            id="acc-profile"
            onSubmit={saveProfile}
            className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                <UserRound size={17} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Profile Information</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Update your account&apos;s display name and email address.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 pt-1">
              <label className="space-y-1.5 block">
                <span className="text-[13.5px] font-semibold text-ink">Name</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="space-y-1.5 block">
                <span className="text-[13.5px] font-semibold text-ink">Email Address</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
              >
                Save changes
              </button>
            </div>
          </form>

          {/* Card 3: Mobile number */}
          <form
            id="acc-mobile"
            onSubmit={saveMobile}
            className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                <Smartphone size={17} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Mobile number</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Used for account recovery and security alerts.
                </p>
              </div>
            </div>

            {!editingMobile ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[14px] text-muted">
                  {hasPhone ? (
                    <span className="font-mono font-semibold text-ink">{profile?.phone}</span>
                  ) : (
                    "No mobile number added yet."
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingMobile(true)}
                  className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  {hasPhone ? "Update mobile number" : "Add mobile number"}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center pt-1">
                <input
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="+91 9876543210"
                  className="h-11 flex-1 rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPhone(profile?.phone ?? "");
                      setEditingMobile(false);
                    }}
                    className="h-10 cursor-pointer rounded-xl border border-line px-4 text-[13px] font-semibold text-ink hover:bg-bg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-10 cursor-pointer rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50"
                  >
                    Save mobile
                  </button>
                </div>
              </div>
            )}
          </form>

          {/* Card 4: Update Password */}
          <form
            id="acc-password"
            onSubmit={savePassword}
            className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                <KeyRound size={17} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Update Password</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Ensure your account is using a long, random password to stay secure.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <label className="block space-y-1.5">
                <span className="text-[13.5px] font-semibold text-ink">Current password</span>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[13.5px] font-semibold text-ink">New password</span>
                <input
                  type="password"
                  value={nextPassword}
                  onChange={(event) => setNextPassword(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-[13.5px] font-semibold text-ink">Confirm password</span>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={busy || !currentPassword || !nextPassword}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[13.5px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
              >
                <Lock size={14} className="text-muted" />
                <span>Update Password</span>
              </button>
            </div>
          </form>

          {/* Card 5: Two-factor authentication */}
          <section id="acc-twofactor" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                  <ShieldCheck size={17} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Two-factor authentication</h2>
                  <p className="mt-0.5 text-[13px] text-muted">
                    Require a 6-digit code from Google Authenticator, 1Password, or Authy when you sign in.
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${
                  has2fa
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-line bg-bg text-muted"
                }`}
              >
                {has2fa ? "On" : "Off"}
              </span>
            </div>

            {has2fa ? (
              <form onSubmit={disableTwoFactor} className="grid gap-3 sm:grid-cols-[1fr_160px_auto] pt-1">
                <input
                  type="password"
                  value={disablePassword}
                  onChange={(event) => setDisablePassword(event.target.value)}
                  placeholder="Current password"
                  className="h-11 rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
                <input
                  inputMode="numeric"
                  value={disableCode}
                  onChange={(event) => setDisableCode(event.target.value)}
                  placeholder="6-digit code"
                  className="h-11 rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 cursor-pointer rounded-xl border border-line px-4 text-[13.5px] font-semibold text-ink hover:bg-bg disabled:opacity-50"
                >
                  Turn off
                </button>
              </form>
            ) : setup ? (
              <form onSubmit={confirmTwoFactor} className="space-y-4 pt-1">
                <div className="flex flex-col gap-5 sm:flex-row">
                  <div className="flex h-44 w-44 shrink-0 items-center justify-center rounded-2xl border border-line bg-white p-2.5">
                    <img
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qr_svg)}`}
                      alt="2FA QR code"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 space-y-3">
                    <p className="text-[13.5px] text-muted">
                      Scan this QR code with your authenticator app, or enter the setup key manually:
                    </p>
                    <p className="break-all rounded-xl bg-bg px-3.5 py-2.5 font-mono text-[13px] text-ink border border-line">
                      {setup.secret}
                    </p>
                    <label className="block space-y-1.5">
                      <span className="text-[13.5px] font-semibold text-ink">6-digit code from the app</span>
                      <input
                        inputMode="numeric"
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-[14px] text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-10 cursor-pointer rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink disabled:opacity-50"
                  >
                    Confirm and turn on
                  </button>
                  <button
                    type="button"
                    onClick={() => setSetup(null)}
                    className="h-10 cursor-pointer rounded-xl border border-line px-4 text-[13.5px] font-semibold text-ink hover:bg-bg"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3 pt-1">
                <p className="text-[13.5px] text-muted">
                  Two-factor authentication is not turned on. Turning it on helps protect your account.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void startTwoFactor()}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50"
                >
                  <ShieldCheck size={16} />
                  <span>Turn on two-factor</span>
                </button>
              </div>
            )}

            {recovery ? (
              <div className="rounded-xl border border-line bg-bg p-4">
                <p className="text-[13px] font-semibold text-ink">Recovery codes (save these now)</p>
                <ul className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[13px] text-ink">
                  {recovery.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {/* Card 6: Workplaces / Account access */}
          <section id="acc-access" className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-4">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-bg border border-line text-muted">
                <Building2 size={17} />
              </div>
              <div>
                <h2 className="text-[16px] font-semibold text-ink">Workplaces &amp; account access</h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  Store data and historical orders stay safe even if this individual login is disabled.
                </p>
              </div>
            </div>

            {!confirmDisableOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200/80 bg-rose-50/40 p-4">
                <div>
                  <p className="text-[13.5px] font-semibold text-rose-800">Disable this login</p>
                  <p className="text-[12.5px] text-rose-700/85">
                    The last platform administrator cannot be disabled.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmDisableOpen(true)}
                  className="h-9 cursor-pointer rounded-xl border border-rose-200 bg-white px-4 text-[13px] font-semibold text-rose-700 hover:bg-rose-50"
                >
                  Disable login...
                </button>
              </div>
            ) : (
              <form
                onSubmit={disableAccount}
                className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/60 p-4"
              >
                <p className="text-[13px] font-semibold text-rose-800">
                  Enter your current password to permanently disable this login and sign out:
                </p>
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="password"
                    value={deletePassword}
                    onChange={(event) => setDeletePassword(event.target.value)}
                    placeholder="Current password"
                    className="h-10 flex-1 rounded-xl border border-rose-200 bg-white px-3.5 text-[14px] text-ink outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDisableOpen(false);
                      setDeletePassword("");
                    }}
                    className="h-10 cursor-pointer rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy || deletePassword.length < 1}
                    className="h-10 cursor-pointer rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white disabled:opacity-50"
                  >
                    Confirm disable
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

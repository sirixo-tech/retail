"use client";

import { notify } from "@selfx/ui";
import {
  Award,
  Bike,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  QrCode,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

interface PortalMethodToggle {
  email_password: boolean;
  mobile_otp: boolean;
}

interface PortalAuthMatrix {
  customer: PortalMethodToggle;
  franchise: PortalMethodToggle;
  driver: PortalMethodToggle;
}

const DEFAULT_MATRIX: PortalAuthMatrix = {
  customer: { email_password: true, mobile_otp: true },
  franchise: { email_password: true, mobile_otp: true },
  driver: { email_password: true, mobile_otp: true },
};

type PortalConfigResponse = {
  email_password?: boolean;
  mobile_otp?: boolean;
};

function normalizePortalToggle(
  raw: PortalConfigResponse | undefined,
  fallback: PortalMethodToggle,
): PortalMethodToggle {
  if (!raw) return fallback;
  const email_password =
    typeof raw.email_password === "boolean" ? raw.email_password : fallback.email_password;
  const mobile_otp =
    typeof raw.mobile_otp === "boolean" ? raw.mobile_otp : fallback.mobile_otp;
  return { email_password, mobile_otp };
}

function readCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        checked ? "bg-accent" : "bg-line"
      }`}
    >
      <span
        className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}

export function PortalAuthSettingsPanel({
  registerSave,
  franchiseEnabled = true,
}: {
  registerSave?: (saveFn: () => Promise<boolean>) => void;
  franchiseEnabled?: boolean;
}) {
  const [matrix, setMatrix] = useState<PortalAuthMatrix>(DEFAULT_MATRIX);
  const matrixRef = useRef<PortalAuthMatrix>(DEFAULT_MATRIX);
  const [loading, setLoading] = useState(true);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [serverFranchiseEnabled, setServerFranchiseEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    matrixRef.current = matrix;
  }, [matrix]);

  useEffect(() => {
    fetch("/api/v1/settings/portal-auth", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          body: {
            data?: {
              franchise_module_enabled?: boolean;
              portal_auth?: {
                customer?: PortalConfigResponse;
                franchise?: PortalConfigResponse;
                driver?: PortalConfigResponse;
              };
            };
          } | null,
        ) => {
          if (typeof body?.data?.franchise_module_enabled === "boolean") {
            setServerFranchiseEnabled(body.data.franchise_module_enabled);
          }
          const pa = body?.data?.portal_auth;
          if (pa) {
            setMatrix({
              customer: normalizePortalToggle(pa.customer, DEFAULT_MATRIX.customer),
              franchise: normalizePortalToggle(pa.franchise, DEFAULT_MATRIX.franchise),
              driver: normalizePortalToggle(pa.driver, DEFAULT_MATRIX.driver),
            });
          }
        },
      )
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!registerSave) return;
    registerSave(async () => {
      try {
        const res = await fetch("/api/v1/settings/portal-auth", {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readCsrf(),
          },
          body: JSON.stringify({ portal_auth: matrixRef.current }),
        });
        return res.ok;
      } catch {
        return false;
      }
    });
    return () => {
      registerSave(async () => true);
    };
  }, [registerSave]);

  function copyPortalUrl(path: string, name: string) {
    if (typeof window === "undefined") return;
    const full = `${window.location.origin}${path}`;
    void navigator.clipboard.writeText(full);
    setCopiedPath(path);
    notify.success(`${name} URL copied to clipboard.`);
    setTimeout(() => setCopiedPath(null), 2000);
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6 text-center text-sm text-muted">
        Loading portal login method settings...
      </div>
    );
  }

  const showFranchisePortal = franchiseEnabled !== false && serverFranchiseEnabled !== false;

  const portals = [
    {
      key: "customer" as const,
      name: "Customer Portal",
      path: "/customer-portal",
      desc: "Walk-in & online customer invoices, Khata credit ledger, returns, and instant repayments.",
      icon: Users,
      iconBg: "bg-accent-soft text-accent border border-accent/20",
      toggles: [
        {
          field: "email_password" as const,
          label: "Email & Password",
          hint: "Allow customers with a provisioned portal password to sign in using email and password.",
          value: matrix.customer.email_password,
        },
        {
          field: "mobile_otp" as const,
          label: "Mobile + OTP",
          hint: "Passwordless 6-digit SMS verification code sent to the customer's registered mobile number.",
          value: matrix.customer.mobile_otp,
        },
      ],
    },
    ...(showFranchisePortal
      ? [
          {
            key: "franchise" as const,
            name: "Franchise Partner Portal",
            path: "/franchise-portal",
            desc: "Royalty invoices, outlet stock, maintenance tickets, and partner KYC documents.",
            icon: Award,
            iconBg: "bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60",
            toggles: [
              {
                field: "email_password" as const,
                label: "Email & Password",
                hint: "Franchise owner credentials provisioned in All Franchises.",
                value: matrix.franchise.email_password,
              },
              {
                field: "mobile_otp" as const,
                label: "Mobile + OTP",
                hint: "6-digit SMS OTP sent to the registered franchise partner mobile number.",
                value: matrix.franchise.mobile_otp,
              },
            ],
          },
        ]
      : []),
    {
      key: "driver" as const,
      name: "Driver Companion App (PWA)",
      path: "/driver-app",
      desc: "In-house delivery riders onboarded under Team → Staff with the Delivery role.",
      icon: Bike,
      iconBg: "bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60",
      toggles: [
        {
          field: "email_password" as const,
          label: "Email & Password",
          hint: "Standard sign-in for in-house delivery staff using their work email and password.",
          value: matrix.driver.email_password,
        },
        {
          field: "mobile_otp" as const,
          label: "Mobile + OTP",
          hint: "6-digit SMS OTP sign-in using the delivery rider's registered mobile number.",
          value: matrix.driver.mobile_otp,
        },
      ],
    },
  ];

  return (
    <div className="space-y-4 pt-4 border-t border-line">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent border border-accent/20">
          <KeyRound size={18} />
        </div>
        <div>
          <h3 className="text-[15px] font-semibold text-ink">Portal Access &amp; Login Methods</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Configure Email &amp; Password and Mobile + OTP access for each external portal. Changes save together when you click Save Settings below.
          </p>
        </div>
      </div>

      {/* Staff QR Check-In Informational Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-900/60 dark:bg-sky-950/30">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-600 text-white shadow-2xs">
            <QrCode size={17} />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-ink">
              Staff Check-In &amp; Self-Service uses each branch&apos;s Store Staff QR Code
            </div>
            <p className="mt-0.5 text-[12px] text-muted leading-snug">
              Employees scan the active QR poster displayed at their store branch to mark attendance, apply for leave, and view their details &amp; payslips—no open public staff portal URL required.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/hrm/staff-qr"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            Staff Check-In QR
          </Link>
          <Link
            href="/qr-builder"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent-btn px-3 text-[12px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
          >
            <QrCode size={13} />
            QR Builder
          </Link>
        </div>
      </div>

      <div className="space-y-3.5">
        {portals.map((p) => {
          const Icon = p.icon;
          const bothDisabled = !p.toggles.some((t) => t.value);
          return (
            <div key={p.key} className="rounded-2xl border border-line bg-surface p-5 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
                <div className="flex items-center gap-3">
                  <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${p.iconBg}`}>
                    <Icon size={17} />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-[14px] font-semibold text-ink">{p.name}</h4>
                      <code className="rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-mono text-muted">
                        {p.path}
                      </code>
                      {bothDisabled ? (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                          Sign-in Disabled
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">{p.desc}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyPortalUrl(p.path, p.name)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    {copiedPath === p.path ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} className="text-muted" />}
                    {copiedPath === p.path ? "Copied" : "Copy URL"}
                  </button>
                  <a
                    href={p.path}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    Open <ExternalLink size={12} className="text-muted" />
                  </a>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {p.toggles.map((t) => (
                  <div
                    key={t.field}
                    className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink">{t.label}</div>
                      <p className="mt-0.5 text-[11.5px] text-muted leading-snug">{t.hint}</p>
                    </div>
                    <ToggleSwitch
                      checked={t.value}
                      label={`${p.name} — ${t.label}`}
                      onChange={(checked) => {
                        setMatrix((prev) => ({
                          ...prev,
                          [p.key]: {
                            ...prev[p.key],
                            [t.field]: checked,
                          },
                        }));
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

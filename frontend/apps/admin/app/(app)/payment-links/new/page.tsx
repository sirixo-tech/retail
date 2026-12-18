"use client";

import {
  Button,
  DateTimePicker,
  ErrorStateBanner,
  FieldError,
  focusFirstInvalidField,
  mapServerValidationErrors,
  notify,
  usePlatformLocalization,
  type FieldErrors,
} from "@selfx/ui";
import {
  ChevronRight,
  Coins,
  FileCheck2,
  Info,
  Link2,
  Mail,
  MessageCircle,
  Send,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../../lib/api";
import { AdminPageHeader } from "../../admin-ui";

type StoreAccount = {
  id: string;
  name: string;
  email?: string | null;
  slug?: string | null;
  kind?: string | null;
  status?: string | null;
};

type CreatePaymentLinkResponse = {
  id: string;
  code: string;
  email_sent?: boolean;
  email_error?: string | null;
};

export default function NewPaymentLinkPage() {
  const router = useRouter();
  const { default_currency: defaultCurrency } = usePlatformLocalization();

  const [stores, setStores] = useState<StoreAccount[]>([]);
  const [loadingStores, setLoadingStores] = useState(true);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const [tenantId, setTenantId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [amountMajor, setAmountMajor] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [recipientEmail, setRecipientEmail] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const loadStores = useCallback(async () => {
    setLoadingStores(true);
    setLoadError(null);
    try {
      const res = await api<{ data?: StoreAccount[] }>("/api/v1/platform/tenants");
      const list = (res?.data ?? []).filter((s) => s.status !== "removed");
      setStores(list);
    } catch (err) {
      setLoadError(extractApiError(err, "Failed to load stores list."));
    } finally {
      setLoadingStores(false);
    }
  }, []);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  function handleStoreChange(nextId: string) {
    setTenantId(nextId);
    setFieldErrors((prev) => ({ ...prev, tenant_id: "" }));
    const match = stores.find((s) => s.id === nextId);
    if (match?.email) {
      setRecipientEmail(match.email);
      setFieldErrors((prev) => ({ ...prev, recipient_email: "" }));
    } else if (!nextId) {
      setRecipientEmail("");
    }
  }

  function validate(): FieldErrors {
    const errs: FieldErrors = {};
    if (!tenantId) {
      errs.tenant_id = "Please select a store or organization.";
    }
    if (!title.trim()) {
      errs.title = "Enter a clear title for this payment request.";
    }
    const numeric = Number(amountMajor);
    if (!amountMajor.trim() || !Number.isFinite(numeric) || numeric < 1) {
      errs.amount_paise = `Enter an amount of at least ${defaultCurrency.symbol}1.00.`;
    }
    if (sendEmail && recipientEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      errs.recipient_email = "Enter a valid recipient email address.";
    }
    if (sendEmail && !recipientEmail.trim()) {
      errs.recipient_email = "Recipient email is required when emailing the link now.";
    }
    if (expiresAt) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        errs.expires_at = "Choose a valid expiry date and time.";
      }
    }
    return errs;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      focusFirstInvalidField(errs);
      return;
    }

    setSubmitting(true);
    setFieldErrors({});
    try {
      await warmCsrf();
      const amountPaise = Math.round(Number(amountMajor) * 100);
      const isoExpiry = expiresAt ? new Date(expiresAt).toISOString() : undefined;

      const res = await api<{ data?: CreatePaymentLinkResponse }>("/api/v1/platform/payment-links", {
        method: "POST",
        body: JSON.stringify({
          tenant_id: tenantId,
          title: title.trim(),
          description: description.trim() || undefined,
          amount_paise: amountPaise,
          expires_at: isoExpiry,
          send_email: sendEmail,
          recipient_email: sendEmail ? recipientEmail.trim() : recipientEmail.trim() || undefined,
        }),
      });

      const created = res?.data;
      const code = created?.code ?? "Payment link";

      if (sendEmail) {
        if (created?.email_sent) {
          notify.success(`${code} created and emailed to ${recipientEmail.trim()}.`);
        } else {
          notify.warn(
            `${code} created, but email could not be sent${created?.email_error ? `: ${created.email_error}` : " (check SMTP settings)"}.`,
            6500,
          );
        }
      } else {
        notify.success(`${code} created. Copy or share the link anytime.`);
      }

      router.push("/payment-links");
    } catch (err) {
      const mapped = mapServerValidationErrors(err);
      if (Object.keys(mapped).length > 0) {
        setFieldErrors(mapped);
        focusFirstInvalidField(mapped);
      }
      notify.error(extractApiError(err, "Could not create payment link.").message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-muted">
        <Link href="/payment-links" className="font-medium transition hover:text-ink">
          Payment Links
        </Link>
        <ChevronRight className="size-3.5 text-faint" />
        <span className="font-semibold text-ink">New Payment Link</span>
      </nav>

      <AdminPageHeader
        icon={Link2}
        iconClass="bg-accent text-accent-ink"
        title="New Payment Link"
        subtitle="The store opens the link, pays with any enabled gateway, and the payment is recorded automatically."
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load stores"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadStores()}
          retrying={loadingStores}
        />
      ) : null}

      {/* 2-Column Layout */}
      <div className="grid gap-6 items-start lg:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left Form Card */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          noValidate
          className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5"
        >
          <div className="border-b border-line pb-4">
            <h2 className="text-[16px] font-semibold text-ink">Link details</h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Choose the store, specify the charge amount, and optionally email the hosted checkout link right away.
            </p>
          </div>

          {/* Store Select */}
          <div>
            <label htmlFor="pl-tenant" className="mb-1.5 block text-[13px] font-semibold text-ink">
              Store <span className="text-rose-500">*</span>
            </label>
            <select
              id="pl-tenant"
              name="tenant_id"
              value={tenantId}
              disabled={loadingStores}
              onChange={(e) => handleStoreChange(e.target.value)}
              className={`h-10 w-full cursor-pointer rounded-xl border bg-surface px-3 text-[13.5px] text-ink outline-none transition focus:border-accent ${
                fieldErrors.tenant_id ? "border-rose-400" : "border-line"
              }`}
            >
              <option value="">
                {loadingStores ? "Loading stores..." : "Select a store or organization..."}
              </option>
              {stores.map((s) => {
                const kindTag = s.kind === "organization" ? "Org" : "Store";
                const meta = [kindTag, s.email].filter(Boolean).join(" · ");
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} ({meta})
                  </option>
                );
              })}
            </select>
            <FieldError message={fieldErrors.tenant_id} />
          </div>

          {/* Title */}
          <div>
            <label htmlFor="pl-title" className="mb-1.5 block text-[13px] font-semibold text-ink">
              Title <span className="text-rose-500">*</span>
            </label>
            <input
              id="pl-title"
              name="title"
              type="text"
              maxLength={180}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setFieldErrors((prev) => ({ ...prev, title: "" }));
              }}
              placeholder="e.g. Custom setup fee"
              className={`h-10 w-full rounded-xl border bg-bg px-3.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface ${
                fieldErrors.title ? "border-rose-400" : "border-line"
              }`}
            />
            <FieldError message={fieldErrors.title} />
          </div>

          {/* Description */}
          <div>
            <label htmlFor="pl-desc" className="mb-1.5 block text-[13px] font-semibold text-ink">
              Description
            </label>
            <textarea
              id="pl-desc"
              name="description"
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional — shown to the store on the payment page and in the email."
              className="w-full rounded-xl border border-line bg-bg px-3.5 py-2.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
            />
          </div>

          {/* 2-Col Row: Amount + Expires */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pl-amount" className="mb-1.5 block text-[13px] font-semibold text-ink">
                Amount ({defaultCurrency.code}) <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[14px] font-semibold text-muted">
                  {defaultCurrency.symbol}
                </span>
                <input
                  id="pl-amount"
                  name="amount_paise"
                  type="number"
                  inputMode="decimal"
                  min="1"
                  step="0.01"
                  value={amountMajor}
                  onChange={(e) => {
                    setAmountMajor(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, amount_paise: "" }));
                  }}
                  placeholder="0.00"
                  className={`num h-10 w-full rounded-xl border bg-bg pr-3.5 pl-9 text-[13.5px] font-medium text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface ${
                    fieldErrors.amount_paise ? "border-rose-400" : "border-line"
                  }`}
                />
              </div>
              <FieldError message={fieldErrors.amount_paise} />
            </div>

            <div>
              <label className="mb-1.5 block text-[13px] font-semibold text-ink">Expires</label>
              <DateTimePicker
                value={expiresAt}
                onChange={(next) => {
                  setExpiresAt(next);
                  setFieldErrors((prev) => ({ ...prev, expires_at: "" }));
                }}
                placeholder="No expiry"
                className="[&>button]:h-10"
              />
              <p className="mt-1 text-[11.5px] text-muted">
                Leave empty for a link that never expires.
              </p>
              <FieldError message={fieldErrors.expires_at} />
            </div>
          </div>

          {/* Email Toggle Switch + Recipient Input */}
          <div className="rounded-2xl border border-line bg-bg/60 p-4 space-y-3.5">
            <div
              onClick={() => setSendEmail((prev) => !prev)}
              className="flex cursor-pointer items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong">
                  <Mail className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-ink">
                    Email the link to the store owner now
                  </p>
                  <p className="text-[12px] text-muted">
                    Sends a branded payment request email immediately after creation.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={sendEmail}
                aria-label="Email the link to the store owner now"
                onClick={(e) => {
                  e.stopPropagation();
                  setSendEmail((prev) => !prev);
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  sendEmail ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    sendEmail ? "translate-x-5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            {sendEmail ? (
              <div className="border-t border-line pt-3.5">
                <label
                  htmlFor="pl-email"
                  className="mb-1.5 block text-[12.5px] font-semibold text-ink"
                >
                  Send to <span className="text-rose-500">*</span>
                </label>
                <input
                  id="pl-email"
                  name="recipient_email"
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => {
                    setRecipientEmail(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, recipient_email: "" }));
                  }}
                  placeholder="owner@store.com"
                  className={`h-10 w-full rounded-xl border bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent ${
                    fieldErrors.recipient_email ? "border-rose-400" : "border-line"
                  }`}
                />
                <FieldError message={fieldErrors.recipient_email} />
              </div>
            ) : null}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-line pt-4">
            <Link
              href="/payment-links"
              className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              Cancel
            </Link>
            <Button type="submit" size="lg" disabled={submitting}>
              {sendEmail ? <Send className="size-4" /> : <Link2 className="size-4" />}
              {submitting ? "Creating Link..." : "Create Link"}
            </Button>
          </div>
        </form>

        {/* Right Sticky Tips Card */}
        <aside className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4 lg:sticky lg:top-6">
          <div className="flex items-center gap-2.5 border-b border-line pb-3.5">
            <div className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent-strong">
              <Info className="size-4" />
            </div>
            <h3 className="text-[15px] font-semibold text-ink">Tips</h3>
          </div>

          <ul className="space-y-4 text-[13px] leading-relaxed text-muted">
            <li className="flex items-start gap-3">
              <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                <Coins className="size-3.5" />
              </div>
              <div>
                <p className="font-semibold text-ink">Platform currency</p>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  The amount is charged in the platform currency ({defaultCurrency.code}); gateways
                  process it like any other billing payment.
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3">
              <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                <MessageCircle className="size-3.5" />
              </div>
              <div>
                <p className="font-semibold text-ink">One-tap WhatsApp sharing</p>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  WhatsApp opens a chat with the payment message pre-filled — just press Send.
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3">
              <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                <FileCheck2 className="size-3.5" />
              </div>
              <div>
                <p className="font-semibold text-ink">Standalone tax invoice</p>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  A paid link shows up under Transactions and Invoices with its own invoice number.
                  It does not change the store&apos;s subscription plan.
                </p>
              </div>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
}

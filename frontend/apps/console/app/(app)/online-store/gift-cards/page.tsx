"use client";

import {
  confirmAction,
  DatePicker,
  ErrorStateBanner,
  Modal,
  notify,
  PageHeader,
  StatusBadge,
  StatusStrip,
} from "@selfx/ui";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Check,
  Copy,
  CreditCard,
  Gift,
  History,
  KeyRound,
  Lock,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Wallet,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type GiftCardStatus = "active" | "depleted" | "expired" | "cancelled";

interface GiftCardDto {
  id: string;
  code: string;
  requires_pin: boolean;
  initial_amount_paise: number;
  balance_paise: number;
  recipient_name: string | null;
  recipient_phone: string | null;
  recipient_email: string | null;
  customer_id: string | null;
  issued_store_id: string | null;
  status: GiftCardStatus;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
}

interface GiftCardSummary {
  total_cards: number;
  active_cards: number;
  total_issued_paise?: number;
  total_redeemed_paise?: number;
  outstanding_liability_paise: number;
}

interface GiftCardTxn {
  id: string;
  type: "issue" | "topup" | "redeem" | "refund_restore" | "void" | string;
  amount_paise: number;
  balance_after_paise: number;
  sale_id?: string | null;
  order_id?: string | null;
  note?: string | null;
  created_at: string;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatInr(paise: number): string {
  const rs = (paise || 0) / 100;
  return `₹${rs.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function apiJson<T>(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { method = "GET", body } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    const xsrf = getCsrfToken();
    if (xsrf) headers["X-XSRF-TOKEN"] = xsrf;
  }
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && typeof window !== "undefined") {
    window.location.href = "/login";
    throw new Error("Session expired.");
  }
  const parsed = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string; details?: Record<string, unknown> };
    message?: string;
    errors?: Record<string, string[]>;
  } | null;
  if (!res.ok) {
    const firstErr = parsed?.errors
      ? Object.values(parsed.errors).flat().find(Boolean)
      : null;
    const err = new Error(firstErr || parsed?.error?.message || parsed?.message || `HTTP ${res.status}`) as Error & {
      details?: Record<string, unknown>;
    };
    err.details = parsed?.error?.details;
    throw err;
  }
  return (parsed && "data" in parsed ? parsed.data : parsed) as T;
}

function printGiftCardSlip(card: GiftCardDto, qrDataUrl: string, pinHint?: string | null) {
  if (typeof window === "undefined") return;
  const win = window.open("", "_blank", "width=460,height=640");
  if (!win) {
    notify.error("Pop-up blocked. Allow pop-ups to print the gift card slip.");
    return;
  }
  const safeCode = card.code.replace(/</g, "&lt;");
  const safeRecipient = (card.recipient_name || "Valued Customer").replace(/</g, "&lt;");
  const safeNotes = (card.notes || "Redeemable online & in-store at POS checkout.").replace(/</g, "&lt;");
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Gift Card ${safeCode}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 360px; margin: 0 auto; background: #fff; border: 2px dashed #cbd5e1; border-radius: 18px; overflow: hidden; }
    .hdr { background: linear-gradient(135deg, #4f46e5, #7c3aed); color: #fff; padding: 20px; text-align: center; }
    .hdr h1 { margin: 0; font-size: 18px; letter-spacing: 0.04em; text-transform: uppercase; }
    .amt { font-size: 30px; font-weight: 800; margin-top: 6px; }
    .body { padding: 20px; text-align: center; }
    .qr { width: 170px; height: 170px; margin: 4px auto 12px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 6px; }
    .code { font-family: ui-monospace, monospace; font-size: 16px; font-weight: 800; letter-spacing: 0.08em; background: #f1f5f9; padding: 8px 12px; border-radius: 10px; display: inline-block; }
    .meta { margin-top: 14px; font-size: 12px; color: #475569; line-height: 1.6; }
    .pin { margin-top: 8px; font-weight: 700; color: #b45309; background: #fef3c7; padding: 4px 10px; border-radius: 8px; display: inline-block; font-size: 12px; }
    @media print { body { background: #fff; padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <h1>Store Gift Card</h1>
      <div class="amt">${formatInr(card.balance_paise)}</div>
    </div>
    <div class="body">
      ${qrDataUrl ? `<img class="qr" src="${qrDataUrl}" alt="Gift Card QR" />` : ""}
      <div><span class="code">${safeCode}</span></div>
      ${pinHint ? `<div><span class="pin">PIN: ${pinHint}</span></div>` : card.requires_pin ? `<div><span class="pin">PIN Protected</span></div>` : ""}
      <div class="meta">
        <div><strong>For:</strong> ${safeRecipient}</div>
        ${card.expires_at ? `<div><strong>Valid until:</strong> ${card.expires_at.slice(0, 10)}</div>` : `<div><strong>Validity:</strong> No Expiry</div>`}
        <div style="margin-top:6px;">${safeNotes}</div>
      </div>
    </div>
  </div>
  <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
}

export default function OnlineStoreGiftCardsPage() {
  const [cards, setCards] = useState<GiftCardDto[]>([]);
  const [summary, setSummary] = useState<GiftCardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | GiftCardStatus>("all");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Issue Gift Card Modal state
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueAmountRs, setIssueAmountRs] = useState("1000");
  const [issuePin, setIssuePin] = useState("");
  const [issueCode, setIssueCode] = useState("");
  const [issueRecipientName, setIssueRecipientName] = useState("");
  const [issueRecipientPhone, setIssueRecipientPhone] = useState("");
  const [issueRecipientEmail, setIssueRecipientEmail] = useState("");
  const [issueExpiresAt, setIssueExpiresAt] = useState("");
  const [issueNotes, setIssueNotes] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [slipCard, setSlipCard] = useState<{ card: GiftCardDto; pin?: string | null } | null>(null);
  const [slipQrUrl, setSlipQrUrl] = useState<string>("");

  // Check Balance Modal state
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lookupCode, setLookupCode] = useState("");
  const [lookupPin, setLookupPin] = useState("");
  const [lookupRequiresPin, setLookupRequiresPin] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<GiftCardDto | null>(null);
  const [lookupValid, setLookupValid] = useState<boolean>(true);
  const [lookupReason, setLookupReason] = useState<string | null>(null);

  // Tenant Operating Profile toggle: gift_voucher_enabled (defaults ON)
  const [giftVoucherEnabled, setGiftVoucherEnabled] = useState<boolean>(true);
  const [togglingGiftVoucher, setTogglingGiftVoucher] = useState<boolean>(false);
  const [canManageProfile, setCanManageProfile] = useState<boolean>(true);

  // Top Up Modal state
  const [topupCard, setTopupCard] = useState<GiftCardDto | null>(null);
  const [topupAmountRs, setTopupAmountRs] = useState("500");
  const [topupNote, setTopupNote] = useState("");
  const [toppingUp, setToppingUp] = useState(false);

  // Ledger Modal state
  const [ledgerCard, setLedgerCard] = useState<GiftCardDto | null>(null);
  const [ledgerTxns, setLedgerTxns] = useState<GiftCardTxn[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const fetchCards = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (search.trim()) params.set("q", search.trim());
      const qs = params.toString();
      const res = await apiJson<{ cards?: GiftCardDto[]; summary?: GiftCardSummary }>(
        `/api/v1/gift-cards${qs ? `?${qs}` : ""}`,
      );
      setCards(Array.isArray(res?.cards) ? res.cards : []);
      setSummary(res?.summary ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load gift cards.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchCards();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fetchCards]);

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/tenant/operating-profile", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 403) {
          setCanManageProfile(false);
          return;
        }
        if (!res.ok) return;
        const body = (await res.json().catch(() => null)) as {
          data?: { gift_voucher_enabled?: boolean };
        } | null;
        if (active && body?.data) {
          setGiftVoucherEnabled(body.data.gift_voucher_enabled !== false);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleToggleGiftVoucher() {
    if (togglingGiftVoucher || !canManageProfile) return;
    const nextValue = !giftVoucherEnabled;
    setTogglingGiftVoucher(true);
    try {
      await apiJson("/api/v1/tenant/operating-profile", {
        method: "PATCH",
        body: { gift_voucher_enabled: nextValue },
      });
      setGiftVoucherEnabled(nextValue);
      notify.success(
        nextValue
          ? "Gift Cards enabled for POS & Online Checkout."
          : "Gift Cards disabled in POS & Online Checkout.",
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not update gift card checkout setting.");
    } finally {
      setTogglingGiftVoucher(false);
    }
  }

  // Generate QR Data URL whenever slipCard changes
  useEffect(() => {
    if (!slipCard) {
      setSlipQrUrl("");
      return;
    }
    let active = true;
    void QRCode.toDataURL(slipCard.card.code, { width: 220, margin: 1 })
      .then((url) => {
        if (active) setSlipQrUrl(url);
      })
      .catch(() => {
        if (active) setSlipQrUrl("");
      });
    return () => {
      active = false;
    };
  }, [slipCard]);

  function openIssueModal() {
    setSlipCard(null);
    setIssueError(null);
    setIssueAmountRs("1000");
    setIssuePin("");
    setIssueCode("");
    setIssueRecipientName("");
    setIssueRecipientPhone("");
    setIssueRecipientEmail("");
    setIssueExpiresAt("");
    setIssueNotes("");
    setIssueOpen(true);
  }

  async function handleIssue(e: FormEvent) {
    e.preventDefault();
    const rs = Number(issueAmountRs);
    if (!Number.isFinite(rs) || rs < 1) {
      setIssueError("Initial gift card value must be at least ₹1.");
      return;
    }
    if (issuePin.trim() && (issuePin.trim().length < 4 || issuePin.trim().length > 12)) {
      setIssueError("Optional PIN must be 4 to 12 characters.");
      return;
    }
    setIssuing(true);
    setIssueError(null);
    try {
      const created = await apiJson<GiftCardDto>("/api/v1/gift-cards", {
        method: "POST",
        body: {
          initial_amount_paise: Math.round(rs * 100),
          code: issueCode.trim() ? issueCode.trim().toUpperCase() : null,
          pin: issuePin.trim() || null,
          recipient_name: issueRecipientName.trim() || null,
          recipient_phone: issueRecipientPhone.trim() || null,
          recipient_email: issueRecipientEmail.trim() || null,
          expires_at: issueExpiresAt.trim() || null,
          notes: issueNotes.trim() || null,
        },
      });
      notify.success(`Gift card ${created.code} issued for ${formatInr(created.initial_amount_paise)}!`);
      setSlipCard({ card: created, pin: issuePin.trim() || null });
      await fetchCards();
    } catch (err) {
      setIssueError(err instanceof Error ? err.message : "Failed to issue gift card.");
    } finally {
      setIssuing(false);
    }
  }

  async function handleLookup(e: FormEvent) {
    e.preventDefault();
    if (!lookupCode.trim()) {
      setLookupError("Enter a gift card code (e.g. SXGC-XXXX-XXXX-XXXX).");
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    setLookupResult(null);
    setLookupValid(true);
    setLookupReason(null);
    try {
      const res = await apiJson<{
        valid?: boolean;
        reason?: string | null;
        message?: string | null;
        card?: GiftCardDto;
      }>("/api/v1/gift-cards/lookup", {
        method: "POST",
        body: {
          code: lookupCode.trim().toUpperCase(),
          pin: lookupPin.trim() || null,
        },
      });
      if (res?.card) {
        setLookupResult(res.card);
        setLookupValid(res.valid !== false && res.card.status === "active" && res.card.balance_paise > 0);
        setLookupReason(res.message || res.reason || null);
        setLookupRequiresPin(false);
      } else {
        setLookupError(res?.message || "Gift card not found.");
      }
    } catch (err) {
      const typed = err as Error & { details?: Record<string, unknown> };
      if (typed.details?.requires_pin) {
        setLookupRequiresPin(true);
      }
      const detailCard = typed.details?.card as GiftCardDto | undefined;
      if (detailCard && detailCard.code) {
        setLookupResult(detailCard);
        setLookupValid(false);
        setLookupReason(typed.message || null);
      } else {
        setLookupError(typed.message || "Gift card not found.");
      }
    } finally {
      setLookupLoading(false);
    }
  }

  async function handleTopup(e: FormEvent) {
    e.preventDefault();
    if (!topupCard) return;
    const rs = Number(topupAmountRs);
    if (!Number.isFinite(rs) || rs < 1) {
      notify.error("Top-up amount must be at least ₹1.");
      return;
    }
    setToppingUp(true);
    try {
      await apiJson<GiftCardDto>(`/api/v1/gift-cards/${topupCard.id}/topup`, {
        method: "POST",
        body: {
          amount_paise: Math.round(rs * 100),
          note: topupNote.trim() || null,
        },
      });
      notify.success(`Added ${formatInr(Math.round(rs * 100))} to ${topupCard.code}.`);
      setTopupCard(null);
      await fetchCards();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to top up gift card.");
    } finally {
      setToppingUp(false);
    }
  }

  async function handleCancelCard(card: GiftCardDto) {
    const ok = await confirmAction({
      title: `Cancel gift card ${card.code}?`,
      message: `This will immediately void the remaining balance of ${formatInr(card.balance_paise)} and block future redemptions.`,
      confirmLabel: "Cancel Card",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await apiJson(`/api/v1/gift-cards/${card.id}/cancel`, {
        method: "POST",
        body: { note: "Cancelled from Console" },
      });
      notify.success(`Gift card ${card.code} cancelled.`);
      await fetchCards();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to cancel gift card.");
    }
  }

  async function openLedger(card: GiftCardDto) {
    setLedgerCard(card);
    setLedgerTxns([]);
    setLedgerLoading(true);
    try {
      const res = await apiJson<{ card: GiftCardDto; transactions: GiftCardTxn[] }>(
        `/api/v1/gift-cards/${card.id}/ledger`,
      );
      if (res?.card) setLedgerCard(res.card);
      setLedgerTxns(Array.isArray(res?.transactions) ? res.transactions : []);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load gift card ledger.");
    } finally {
      setLedgerLoading(false);
    }
  }

  function handleCopyCode(c: string) {
    void navigator.clipboard.writeText(c);
    setCopiedCode(c);
    notify.success(`Copied ${c}`);
    setTimeout(() => setCopiedCode((prev) => (prev === c ? null : prev)), 1800);
  }

  const liabilityKpis = useMemo(() => {
    const totalIssuedPaise =
      typeof summary?.total_issued_paise === "number"
        ? summary.total_issued_paise
        : cards.reduce((s, c) => s + (c.initial_amount_paise || 0), 0);
    const totalRedeemedPaise =
      typeof summary?.total_redeemed_paise === "number"
        ? summary.total_redeemed_paise
        : cards.reduce((s, c) => {
            if (c.status === "cancelled") return s;
            return s + Math.max(0, (c.initial_amount_paise || 0) - (c.balance_paise || 0));
          }, 0);
    const outstandingPaise =
      typeof summary?.outstanding_liability_paise === "number"
        ? summary.outstanding_liability_paise
        : cards.reduce((s, c) => s + (c.status === "active" ? c.balance_paise : 0), 0);
    const activeCards =
      typeof summary?.active_cards === "number"
        ? summary.active_cards
        : cards.filter((c) => c.status === "active").length;
    return {
      totalIssuedPaise,
      totalRedeemedPaise,
      outstandingPaise,
      activeCards,
      totalCards: typeof summary?.total_cards === "number" ? summary.total_cards : cards.length,
    };
  }, [cards, summary]);

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Gift className="size-5" />}
        title="Gift Cards & Store Credit Vouchers"
        description="Issue multi-branch gift cards redeemable across Online Store and POS, track outstanding liability, print QR slips, and audit immutable ledgers."
        chips={[
          { label: `${liabilityKpis.activeCards} active cards`, tone: "success" },
          { label: `${formatInr(liabilityKpis.outstandingPaise)} liability`, tone: "warn" },
        ]}
        actions={
          <>
            <button
              type="button"
              onClick={() => void fetchCards()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw className={`size-3.5 text-muted ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setLookupCode("");
                setLookupPin("");
                setLookupRequiresPin(false);
                setLookupError(null);
                setLookupResult(null);
                setLookupValid(true);
                setLookupReason(null);
                setLookupOpen(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              <Search className="size-3.5 text-accent" />
              Check Balance
            </button>
            <button
              type="button"
              onClick={openIssueModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus className="size-4" />
              Issue Gift Card
            </button>
          </>
        }
      />

      {error ? (
        <ErrorStateBanner
          title="Could not load gift cards"
          message={error}
          onRetry={() => void fetchCards()}
          retrying={loading}
        />
      ) : null}

      {/* Checkout Availability Control (Tenant Operating Profile) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${
              giftVoucherEnabled
                ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "bg-surface-muted text-muted"
            }`}
          >
            <Gift className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-semibold text-ink">
                Enable Gift Cards in POS &amp; Online Checkout
              </span>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                  giftVoucherEnabled
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-line bg-surface-muted text-muted"
                }`}
              >
                {giftVoucherEnabled ? "Enabled" : "Disabled"}
              </span>
            </div>
            <p className="mt-0.5 text-[12px] text-muted">
              Allow cashiers and online shoppers to redeem active gift card vouchers (full or split tender).
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={giftVoucherEnabled}
          aria-label="Enable Gift Cards in POS & Online Checkout"
          disabled={togglingGiftVoucher || !canManageProfile}
          onClick={() => void handleToggleGiftVoucher()}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
            canManageProfile ? "cursor-pointer" : "cursor-not-allowed"
          } ${giftVoucherEnabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"}`}
        >
          <span
            className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
              giftVoucherEnabled ? "translate-x-5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {/* Liability KPI Strip */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Total Issued &amp; Top-Ups</span>
            <div className="flex size-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300">
              <CreditCard className="size-4" />
            </div>
          </div>
          <p className="num mt-2 text-2xl font-bold tracking-tight text-ink">
            {formatInr(liabilityKpis.totalIssuedPaise)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Issues + top-ups across {liabilityKpis.totalCards} vouchers</p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Total Redeemed</span>
            <div className="flex size-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
              <ArrowDownLeft className="size-4" />
            </div>
          </div>
          <p className="num mt-2 text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            {formatInr(liabilityKpis.totalRedeemedPaise)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Net redemptions less cancel restores</p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Outstanding Liability</span>
            <div className="flex size-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300">
              <Wallet className="size-4" />
            </div>
          </div>
          <p className="num mt-2 text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
            {formatInr(liabilityKpis.outstandingPaise)}
          </p>
          <p className="mt-1 text-[11px] text-muted">Active non-expired unredeemed balances</p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">Active Cards</span>
            <div className="flex size-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Gift className="size-4" />
            </div>
          </div>
          <p className="num mt-2 text-2xl font-bold tracking-tight text-ink">
            {liabilityKpis.activeCards}
            <span className="text-sm font-normal text-muted"> / {liabilityKpis.totalCards}</span>
          </p>
          <p className="mt-1 text-[11px] text-muted">Ready for POS &amp; Online checkout</p>
        </div>
      </div>

      {/* Gift Cards Table Card */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={liabilityKpis.activeCards > 0 ? "active" : "draft"} />

        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search card code, recipient name, phone..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface pl-9 pr-8 text-xs text-ink outline-none focus:border-accent"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {(
              [
                ["all", "All"],
                ["active", "Active"],
                ["depleted", "Depleted"],
                ["expired", "Expired"],
                ["cancelled", "Cancelled"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === key
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && cards.length === 0 ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
              <Gift className="size-5" />
            </div>
            <p className="mt-3 text-sm font-bold text-ink">No gift cards found</p>
            <p className="mt-1 max-w-md text-xs text-muted">
              Issue your first digital or printable QR gift card for festive gifting, corporate vouchers, or store credit.
            </p>
            <button
              type="button"
              onClick={openIssueModal}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink cursor-pointer"
            >
              <Plus className="size-4" />
              Issue Gift Card
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Gift Card Code</th>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Balance / Issued</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-xs">
                {cards.map((card) => {
                  const pctLeft =
                    card.initial_amount_paise > 0
                      ? Math.min(100, Math.round((card.balance_paise / card.initial_amount_paise) * 100))
                      : 0;
                  return (
                    <tr key={card.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-lg border border-line bg-accent-soft px-2.5 py-1 font-mono text-[11.5px] font-bold tracking-wider text-accent">
                            {card.code}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyCode(card.code)}
                            title="Copy code"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink cursor-pointer"
                          >
                            {copiedCode === card.code ? (
                              <Check className="size-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="size-3.5" />
                            )}
                          </button>
                          {card.requires_pin ? (
                            <span
                              title="PIN protected"
                              className="inline-flex items-center gap-0.5 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/45 dark:text-amber-300"
                            >
                              <Lock className="size-2.5" />
                              PIN
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-ink">{card.recipient_name || "Walk-in / Unassigned"}</p>
                        <p className="text-[11px] text-muted">
                          {[card.recipient_phone, card.recipient_email].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 min-w-[190px]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="num font-bold text-ink">{formatInr(card.balance_paise)}</span>
                          <span className="num text-[11px] text-muted">
                            of {formatInr(card.initial_amount_paise)}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={`h-full rounded-full ${
                              card.status === "cancelled"
                                ? "bg-rose-500"
                                : pctLeft > 30
                                  ? "bg-emerald-500"
                                  : "bg-amber-500"
                            }`}
                            style={{ width: `${pctLeft}%` }}
                          />
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-muted">
                        {card.expires_at ? card.expires_at.slice(0, 10) : "Never"}
                      </td>

                      <td className="px-4 py-3.5">
                        <StatusBadge
                          status={
                            card.status === "active"
                              ? "active"
                              : card.status === "depleted"
                                ? "inactive"
                                : card.status === "expired"
                                  ? "expired"
                                  : "cancelled"
                          }
                          label={card.status}
                        />
                      </td>

                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSlipCard({ card, pin: null });
                              setIssueOpen(true);
                            }}
                            title="Printable QR Gift Card Slip"
                            className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent/40 hover:text-accent cursor-pointer"
                          >
                            <QrCode className="size-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void openLedger(card)}
                            title="Ledger History"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                          >
                            <History className="size-3.5 text-muted" />
                            Ledger
                          </button>

                          {card.status === "active" || card.status === "depleted" ? (
                            <button
                              type="button"
                              onClick={() => {
                                setTopupCard(card);
                                setTopupAmountRs("500");
                                setTopupNote("");
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-[11.5px] font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/45 dark:text-emerald-300 cursor-pointer"
                            >
                              <Plus className="size-3.5" />
                              Top Up
                            </button>
                          ) : null}

                          {card.status === "active" ? (
                            <button
                              type="button"
                              onClick={() => void handleCancelCard(card)}
                              title="Cancel Gift Card"
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-400 cursor-pointer"
                            >
                              <Ban className="size-3.5" />
                            </button>
                          ) : null}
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

      {/* ISSUE GIFT CARD + PRINTABLE QR SLIP MODAL */}
      <Modal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        size="md"
        tone="brand"
        icon={slipCard ? <QrCode className="size-5" /> : <Gift className="size-5" />}
        eyebrow={slipCard ? "Printable Voucher Ready" : "Multi-Branch Store Credit"}
        title={slipCard ? `Gift Card · ${slipCard.card.code}` : "Issue New Gift Card"}
        description={
          slipCard
            ? "Scan this QR code at POS checkout or share the voucher code for online storefront redemption."
            : "Create a redeemable gift card with optional PIN protection, expiry date, and printable QR slip."
        }
        footer={
          slipCard ? (
            <div className="flex w-full items-center justify-between gap-2">
              <button
                type="button"
                onClick={openIssueModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                <Plus className="size-3.5" />
                Issue Another
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printGiftCardSlip(slipCard.card, slipQrUrl, slipCard.pin)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Printer className="size-3.5" />
                  Print QR Slip
                </button>
                <button
                  type="button"
                  onClick={() => setIssueOpen(false)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                disabled={issuing}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="issue-gift-card-form"
                disabled={issuing}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                <Check className="size-3.5" />
                {issuing ? "Issuing..." : "Issue Gift Card"}
              </button>
            </>
          )
        }
      >
        {slipCard ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto max-w-xs overflow-hidden rounded-2xl border-2 border-dashed border-line bg-surface-muted/35 p-5">
              <p className="text-[11px] font-bold uppercase tracking-widest text-accent">
                Gift Card Voucher
              </p>
              <p className="num mt-1 text-3xl font-extrabold text-ink">
                {formatInr(slipCard.card.balance_paise)}
              </p>

              {slipQrUrl ? (
                <div className="mx-auto my-4 inline-flex rounded-2xl border border-line bg-white p-2.5 shadow-xs">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={slipQrUrl} alt="Gift card QR code" className="size-40" />
                </div>
              ) : null}

              <div className="flex items-center justify-center gap-2">
                <span className="rounded-xl border border-line bg-surface px-3 py-1.5 font-mono text-sm font-bold tracking-wider text-ink">
                  {slipCard.card.code}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyCode(slipCard.card.code)}
                  className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-ink cursor-pointer"
                >
                  <Copy className="size-3.5" />
                </button>
              </div>

              {slipCard.pin ? (
                <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  <KeyRound className="size-3.5" />
                  PIN: {slipCard.pin}
                </p>
              ) : null}

              <div className="mt-3 space-y-0.5 text-xs text-muted">
                {slipCard.card.recipient_name ? (
                  <p>
                    Recipient: <strong className="text-ink">{slipCard.card.recipient_name}</strong>
                  </p>
                ) : null}
                <p>
                  Expires:{" "}
                  <strong className="text-ink">
                    {slipCard.card.expires_at ? slipCard.card.expires_at.slice(0, 10) : "Never"}
                  </strong>
                </p>
              </div>
            </div>
          </div>
        ) : (
          <form id="issue-gift-card-form" onSubmit={(e) => void handleIssue(e)} className="space-y-4">
            {issueError ? <ErrorStateBanner title="Could not issue card" message={issueError} /> : null}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-semibold text-ink">
                  Card Amount (₹) <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-1">
                  {[500, 1000, 2000, 5000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setIssueAmountRs(String(amt))}
                      className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                        issueAmountRs === String(amt)
                          ? "bg-accent text-accent-ink"
                          : "bg-surface-muted text-muted hover:text-ink"
                      }`}
                    >
                      ₹{amt.toLocaleString("en-IN")}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                required
                min={1}
                step="1"
                value={issueAmountRs}
                onChange={(e) => setIssueAmountRs(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-bold text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Optional 4-Digit PIN
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={issuePin}
                  onChange={(e) => setIssuePin(e.target.value)}
                  placeholder="e.g. 4821 (leave blank for none)"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Custom Code <span className="font-normal text-muted">(Auto SXGC)</span>
                </label>
                <input
                  type="text"
                  maxLength={32}
                  value={issueCode}
                  onChange={(e) => setIssueCode(e.target.value.toUpperCase())}
                  placeholder="Auto-generated"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Recipient Name</label>
                <input
                  type="text"
                  value={issueRecipientName}
                  onChange={(e) => setIssueRecipientName(e.target.value)}
                  placeholder="e.g. Ananya Sharma"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Recipient Phone</label>
                <input
                  type="tel"
                  value={issueRecipientPhone}
                  onChange={(e) => setIssueRecipientPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Recipient Email</label>
                <input
                  type="email"
                  value={issueRecipientEmail}
                  onChange={(e) => setIssueRecipientEmail(e.target.value)}
                  placeholder="ananya@example.com"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Expiry Date</label>
                <DatePicker
                  value={issueExpiresAt}
                  onChange={setIssueExpiresAt}
                  placeholder="No expiry"
                  triggerClassName="h-9.5 w-full rounded-xl border-line text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Personal Note</label>
              <input
                type="text"
                maxLength={500}
                value={issueNotes}
                onChange={(e) => setIssueNotes(e.target.value)}
                placeholder="e.g. Happy Diwali! Valid across all store branches."
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </form>
        )}
      </Modal>

      {/* CHECK BALANCE QUICK MODAL */}
      <Modal
        open={lookupOpen}
        onClose={() => setLookupOpen(false)}
        size="sm"
        tone="info"
        icon={<Search className="size-5" />}
        eyebrow="Live Voucher Lookup"
        title="Check Gift Card Balance"
        description="Verify remaining balance, PIN protection, and expiry before redemption."
        footer={
          <button
            type="button"
            onClick={() => setLookupOpen(false)}
            className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            Close
          </button>
        }
      >
        <form onSubmit={(e) => void handleLookup(e)} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Gift Card Code</label>
            <input
              type="text"
              required
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
              placeholder="SXGC-XXXX-XXXX-XXXX"
              className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-bold uppercase tracking-wider text-ink outline-none focus:border-accent"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">
              PIN {lookupRequiresPin ? <span className="text-rose-500">* Required</span> : "(If PIN-protected)"}
            </label>
            <input
              type="password"
              value={lookupPin}
              onChange={(e) => setLookupPin(e.target.value)}
              placeholder="4-digit PIN"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
            />
          </div>

          <button
            type="submit"
            disabled={lookupLoading}
            className="inline-flex h-9.5 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Search className="size-3.5" />
            {lookupLoading ? "Checking..." : "Check Balance"}
          </button>

          {lookupError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {lookupError}
            </div>
          ) : null}

          {lookupResult ? (
            <div
              className={`rounded-2xl border p-4 text-center ${
                lookupValid && lookupResult.status === "active" && lookupResult.balance_paise > 0
                  ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/60 dark:bg-emerald-950/35"
                  : lookupResult.status === "cancelled" || lookupResult.status === "expired"
                    ? "border-rose-200 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/35"
                    : "border-amber-200 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/35"
              }`}
            >
              <div className="flex items-center justify-center gap-2">
                <p
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    lookupValid && lookupResult.status === "active" && lookupResult.balance_paise > 0
                      ? "text-emerald-700 dark:text-emerald-300"
                      : lookupResult.status === "cancelled" || lookupResult.status === "expired"
                        ? "text-rose-700 dark:text-rose-300"
                        : "text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {lookupValid && lookupResult.status === "active" && lookupResult.balance_paise > 0
                    ? "Available Balance"
                    : "Remaining Balance"}
                </p>
                <StatusBadge
                  status={
                    lookupResult.status === "active"
                      ? "active"
                      : lookupResult.status === "depleted"
                        ? "inactive"
                        : lookupResult.status === "expired"
                          ? "expired"
                          : "cancelled"
                  }
                  label={lookupResult.status}
                  className="text-[10px] py-0"
                />
              </div>
              <p
                className={`num mt-1 text-3xl font-extrabold ${
                  lookupValid && lookupResult.status === "active" && lookupResult.balance_paise > 0
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-ink"
                }`}
              >
                {formatInr(lookupResult.balance_paise)}
              </p>
              <p className="mt-1 font-mono text-xs font-semibold text-ink">{lookupResult.code}</p>
              <p className="mt-1 text-[11px] text-muted">
                {lookupResult.recipient_name ? `${lookupResult.recipient_name} · ` : ""}
                Initial {formatInr(lookupResult.initial_amount_paise)} ·{" "}
                {lookupResult.expires_at ? `Expires ${lookupResult.expires_at.slice(0, 10)}` : "No expiry"}
              </p>
              {!lookupValid ? (
                <p className="mt-2 text-[11.5px] font-semibold text-amber-800 dark:text-amber-300">
                  {lookupReason ||
                    (lookupResult.status === "depleted"
                      ? "Card balance is ₹0.00 (depleted). Top up this card to reactivate."
                      : lookupResult.status === "expired"
                        ? "This gift card has expired and cannot be redeemed."
                        : lookupResult.status === "cancelled"
                          ? "This gift card has been cancelled."
                          : "This gift card is currently not redeemable.")}
                </p>
              ) : null}
            </div>
          ) : null}
        </form>
      </Modal>

      {/* TOP UP MODAL */}
      <Modal
        open={Boolean(topupCard)}
        onClose={() => setTopupCard(null)}
        size="sm"
        tone="success"
        icon={<ArrowUpRight className="size-5" />}
        eyebrow="Add Store Credit"
        title={topupCard ? `Top Up · ${topupCard.code}` : "Top Up Gift Card"}
        description={
          topupCard
            ? `Current balance: ${formatInr(topupCard.balance_paise)}. Funds become immediately redeemable.`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={() => setTopupCard(null)}
              disabled={toppingUp}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="topup-gc-form"
              disabled={toppingUp}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="size-3.5" />
              {toppingUp ? "Topping Up..." : "Confirm Top Up"}
            </button>
          </>
        }
      >
        <form id="topup-gc-form" onSubmit={(e) => void handleTopup(e)} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Top-Up Amount (₹)</label>
            <input
              type="number"
              required
              min={1}
              value={topupAmountRs}
              onChange={(e) => setTopupAmountRs(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-bold text-ink outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Reference Note</label>
            <input
              type="text"
              maxLength={255}
              value={topupNote}
              onChange={(e) => setTopupNote(e.target.value)}
              placeholder="e.g. Cash reload at counter"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
        </form>
      </Modal>

      {/* LEDGER HISTORY MODAL */}
      <Modal
        open={Boolean(ledgerCard)}
        onClose={() => setLedgerCard(null)}
        size="lg"
        tone="info"
        icon={<History className="size-5" />}
        eyebrow="Immutable Gift Card Audit Trail"
        title={ledgerCard ? `Ledger · ${ledgerCard.code}` : "Gift Card Ledger"}
        description={
          ledgerCard
            ? `Balance: ${formatInr(ledgerCard.balance_paise)} (Initial: ${formatInr(ledgerCard.initial_amount_paise)})`
            : undefined
        }
        footer={
          <button
            type="button"
            onClick={() => setLedgerCard(null)}
            className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            Close
          </button>
        }
      >
        {ledgerLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-surface-muted" />
            ))}
          </div>
        ) : ledgerTxns.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">No ledger transactions found.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-surface-muted/45 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Event</th>
                  <th className="px-4 py-2.5">Note</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {ledgerTxns.map((tx) => {
                  const isCredit = ["issue", "topup", "refund_restore"].includes(tx.type);
                  return (
                    <tr key={tx.id}>
                      <td className="px-4 py-2.5 text-muted whitespace-nowrap">
                        {new Date(tx.created_at).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusBadge
                          status={
                            tx.type === "issue" || tx.type === "topup" || tx.type === "refund_restore"
                              ? "active"
                              : tx.type === "redeem"
                                ? "in_transit"
                                : "cancelled"
                          }
                          label={tx.type.replace(/_/g, " ")}
                          className="text-[10.5px] py-0"
                        />
                      </td>
                      <td className="px-4 py-2.5 text-ink">{tx.note || "—"}</td>
                      <td
                        className={`num px-4 py-2.5 text-right font-bold ${
                          isCredit
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {isCredit ? "+" : "-"}
                        {formatInr(tx.amount_paise)}
                      </td>
                      <td className="num px-4 py-2.5 text-right font-semibold text-ink">
                        {formatInr(tx.balance_after_paise)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}

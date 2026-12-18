"use client";

import { FieldError, notify } from "@selfx/ui";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  GripVertical,
  HelpCircle,
  Layers,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

export type HelpFaqCategory =
  | "Orders & Tracking"
  | "Delivery & Slots"
  | "Payments & Refunds"
  | "Returns & Exchanges"
  | "General";

export interface HelpFaqItem {
  id: string;
  question: string;
  answer: string;
  category: HelpFaqCategory;
  enabled: boolean;
  sortOrder: number;
}

const FAQ_CATEGORIES: HelpFaqCategory[] = [
  "Orders & Tracking",
  "Delivery & Slots",
  "Payments & Refunds",
  "Returns & Exchanges",
  "General",
];

const CATEGORY_BADGE_STYLES: Record<HelpFaqCategory, string> = {
  "Orders & Tracking":
    "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-200",
  "Delivery & Slots":
    "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-200",
  "Payments & Refunds":
    "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200",
  "Returns & Exchanges":
    "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200",
  General:
    "border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
};

const SEEDED_STOREFRONT_FAQS: HelpFaqItem[] = [
  {
    id: "faq-track-order",
    question: "Where is my order right now?",
    answer:
      "Open the Track Order page or tap any active order in your Profile to view live packing status, rider assignment, and real-time doorstep delivery ETA.",
    category: "Orders & Tracking",
    enabled: true,
    sortOrder: 1,
  },
  {
    id: "faq-missing-damaged",
    question: "Items are missing or damaged in my delivery",
    answer:
      "We are sorry for the inconvenience! Please tap your delivered order in Profile → Request Return / Issue within 24 hours of delivery with a quick photo, or reach out on our store helpline for an immediate replacement or refund.",
    category: "Orders & Tracking",
    enabled: true,
    sortOrder: 2,
  },
  {
    id: "faq-payment-debited",
    question: "Payment was debited but order did not confirm",
    answer:
      "If UPI or card payment was deducted and the order did not appear immediately, banks automatically reverse failed gateway debits within 3–5 business days. Share your UPI UTR or transaction ID with store support if you need help verifying it.",
    category: "Payments & Refunds",
    enabled: true,
    sortOrder: 3,
  },
  {
    id: "faq-return-refund",
    question: "How do I request a return or refund?",
    answer:
      "Go to My Orders in your Profile, select the eligible order, and choose Request Return. Once our store team inspects the return, prepaid refunds are credited to your original payment method within 3–5 business days.",
    category: "Returns & Exchanges",
    enabled: true,
    sortOrder: 4,
  },
  {
    id: "faq-delivery-hours",
    question: "What are your store delivery hours & slots?",
    answer:
      "We dispatch orders daily during store operating hours. You can choose Express delivery or pick a convenient scheduled delivery slot directly at checkout.",
    category: "Delivery & Slots",
    enabled: true,
    sortOrder: 5,
  },
  {
    id: "faq-contact-support",
    question: "How can I contact store support?",
    answer:
      "You can call our store helpline, message us on WhatsApp, or email our support team directly using the contact links below. Please keep your order number handy for faster assistance.",
    category: "General",
    enabled: true,
    sortOrder: 6,
  },
];

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function normalizeCategory(raw: unknown): HelpFaqCategory {
  const val = String(raw || "").trim();
  if ((FAQ_CATEGORIES as string[]).includes(val)) return val as HelpFaqCategory;
  const lower = val.toLowerCase();
  if (lower.includes("order") || lower.includes("track")) return "Orders & Tracking";
  if (lower.includes("deliver") || lower.includes("slot") || lower.includes("ship")) return "Delivery & Slots";
  if (lower.includes("pay") || lower.includes("upi") || lower.includes("refund")) return "Payments & Refunds";
  if (lower.includes("return") || lower.includes("exchange")) return "Returns & Exchanges";
  return "General";
}

function normalizeFaqList(raw: unknown): HelpFaqItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, idx) => ({
      id: String(item.id || `faq-${idx + 1}`),
      question: String(item.question || "").trim(),
      answer: String(item.answer || "").trim(),
      category: normalizeCategory(item.category),
      enabled: item.enabled !== false,
      sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : idx + 1,
    }))
    .filter((item) => item.question.length > 0 || item.answer.length > 0)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((item, idx) => ({ ...item, sortOrder: idx + 1 }));
}

export default function OnlineStoreHelpFaqsPage() {
  const [storeId, setStoreId] = useState("");
  const [storeName, setStoreName] = useState("Your Store");
  const [storeSlug, setStoreSlug] = useState("");
  const [remoteOnlineSettings, setRemoteOnlineSettings] = useState<Record<string, unknown>>({});
  const [contactMeta, setContactMeta] = useState<{
    supportPhone?: string;
    supportEmail?: string;
    whatsappNumber?: string;
    supportHoursText?: string;
  }>({});

  const [faqs, setFaqs] = useState<HelpFaqItem[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("[]");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Filters
  const [selectedCategory, setSelectedCategory] = useState<"All" | HelpFaqCategory>("All");
  const [searchQuery, setSearchQuery] = useState("");

  // Drag & Drop state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  // Add / Edit Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftQuestion, setDraftQuestion] = useState("");
  const [draftAnswer, setDraftAnswer] = useState("");
  const [draftCategory, setDraftCategory] = useState<HelpFaqCategory>("Orders & Tracking");
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [formErrors, setFormErrors] = useState<{ question?: string; answer?: string }>({});

  // Delete / Reset confirmation modals
  const [deleteTarget, setDeleteTarget] = useState<HelpFaqItem | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Storefront Live Preview state
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewCategory, setPreviewCategory] = useState<"All" | HelpFaqCategory>("All");
  const [expandedPreviewId, setExpandedPreviewId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const meRes = await fetch("/api/v1/auth/staff/me", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!meRes.ok) {
        notify.error("Could not load store session.");
        return;
      }
      const meBody = (await meRes.json()) as {
        data?: {
          tenant?: { name?: string; slug?: string };
          store?: { id?: string; name?: string; slug?: string };
        };
      };
      const resolvedStoreId = meBody.data?.store?.id ?? "";
      const resolvedName = meBody.data?.store?.name ?? meBody.data?.tenant?.name ?? "Your Store";
      const resolvedSlug = meBody.data?.store?.slug ?? meBody.data?.tenant?.slug ?? "";
      setStoreId(resolvedStoreId);
      setStoreName(resolvedName);
      setStoreSlug(resolvedSlug);

      if (!resolvedStoreId) return;

      const receiptRes = await fetch(`/api/v1/stores/${encodeURIComponent(resolvedStoreId)}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!receiptRes.ok) {
        notify.error("Could not load online store settings.");
        return;
      }
      const rBody = (await receiptRes.json()) as {
        data?: { online_store_settings?: Record<string, unknown> };
      };
      const online =
        rBody.data?.online_store_settings && typeof rBody.data.online_store_settings === "object"
          ? rBody.data.online_store_settings
          : {};
      setRemoteOnlineSettings(online);

      const contact = (online.contact && typeof online.contact === "object"
        ? online.contact
        : {}) as Record<string, unknown>;
      setContactMeta({
        supportPhone: typeof contact.supportPhone === "string" ? contact.supportPhone : "",
        supportEmail: typeof contact.supportEmail === "string" ? contact.supportEmail : "",
        whatsappNumber: typeof contact.whatsappNumber === "string" ? contact.whatsappNumber : "",
        supportHoursText: typeof contact.supportHoursText === "string" ? contact.supportHoursText : "",
      });

      const fromHelpFaqs = normalizeFaqList(online.helpFaqs);
      const fromLegacy = normalizeFaqList(contact.generalInquiries);
      const initialList =
        fromHelpFaqs.length > 0
          ? fromHelpFaqs
          : fromLegacy.length > 0
            ? fromLegacy
            : SEEDED_STOREFRONT_FAQS;

      setFaqs(initialList);
      setSavedSnapshot(JSON.stringify(fromHelpFaqs.length > 0 ? fromHelpFaqs : fromLegacy.length > 0 ? fromLegacy : []));
      if (initialList[0]) {
        setExpandedPreviewId(initialList[0].id);
      }
    } catch {
      notify.error("Network error loading Help & FAQs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const isDirty = useMemo(() => JSON.stringify(faqs) !== savedSnapshot, [faqs, savedSnapshot]);

  const persistFaqs = useCallback(
    async (nextFaqs: HelpFaqItem[], toastMessage?: string) => {
      if (!storeId) {
        notify.warning("Store is still loading. Please try again in a moment.");
        return;
      }
      setSaving(true);
      try {
        const ordered = nextFaqs.map((item, idx) => ({ ...item, sortOrder: idx + 1 }));
        const existingContact =
          remoteOnlineSettings.contact && typeof remoteOnlineSettings.contact === "object"
            ? (remoteOnlineSettings.contact as Record<string, unknown>)
            : {};

        // Clean payload without retired keys
        const cleanBase = { ...remoteOnlineSettings };
        delete cleanBase.inviteCodes;
        delete cleanBase.serviceableLocations;
        delete cleanBase.payments;
        delete cleanBase.shippingMethods;

        const nextOnlineSettings: Record<string, unknown> = {
          ...cleanBase,
          helpFaqs: ordered,
          contact: {
            ...existingContact,
            generalInquiries: ordered.map((f) => ({
              id: f.id,
              question: f.question,
              answer: f.answer,
              category: f.category,
              enabled: f.enabled,
            })),
          },
        };

        const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/receipt`, {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrfToken(),
          },
          body: JSON.stringify({ online_store_settings: nextOnlineSettings }),
        });

        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          notify.error(err?.error?.message || "Could not save Help & FAQs. Please try again.");
          return;
        }

        setRemoteOnlineSettings(nextOnlineSettings);
        setFaqs(ordered);
        setSavedSnapshot(JSON.stringify(ordered));
        notify.success(toastMessage || "Storefront Help & FAQs saved and synced.");
      } catch {
        notify.error("Network error saving Help & FAQs.");
      } finally {
        setSaving(false);
      }
    },
    [remoteOnlineSettings, storeId],
  );

  const persistRef = useRef(persistFaqs);
  persistRef.current = persistFaqs;
  const faqsRef = useRef(faqs);
  faqsRef.current = faqs;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void persistRef.current(faqsRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Derived metrics
  const liveCount = useMemo(() => faqs.filter((f) => f.enabled).length, [faqs]);
  const activeCategoriesCount = useMemo(
    () => new Set(faqs.filter((f) => f.enabled).map((f) => f.category)).size,
    [faqs],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: faqs.length };
    FAQ_CATEGORIES.forEach((cat) => {
      counts[cat] = faqs.filter((f) => f.category === cat).length;
    });
    return counts;
  }, [faqs]);

  const filteredFaqs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return faqs.filter((f) => {
      if (selectedCategory !== "All" && f.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
      );
    });
  }, [faqs, selectedCategory, searchQuery]);

  const previewFaqs = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    return faqs.filter((f) => {
      if (!f.enabled) return false;
      if (previewCategory !== "All" && f.category !== previewCategory) return false;
      if (!q) return true;
      return f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q);
    });
  }, [faqs, previewCategory, previewSearch]);

  const canReorder = selectedCategory === "All" && !searchQuery.trim();

  function moveFaq(id: string, delta: -1 | 1) {
    const idx = faqs.findIndex((f) => f.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= faqs.length) return;
    const next = [...faqs];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setFaqs(next.map((item, i) => ({ ...item, sortOrder: i + 1 })));
  }

  function reorderByDrop(sourceId: string, targetId: string) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const fromIdx = faqs.findIndex((f) => f.id === sourceId);
    const toIdx = faqs.findIndex((f) => f.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...faqs];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setFaqs(next.map((item, i) => ({ ...item, sortOrder: i + 1 })));
  }

  function toggleFaqActive(id: string) {
    const next = faqs.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f));
    setFaqs(next);
  }

  function openAddModal() {
    setEditingId(null);
    setDraftQuestion("");
    setDraftAnswer("");
    setDraftCategory(selectedCategory === "All" ? "Orders & Tracking" : selectedCategory);
    setDraftEnabled(true);
    setFormErrors({});
    setEditorOpen(true);
  }

  function openEditModal(item: HelpFaqItem) {
    setEditingId(item.id);
    setDraftQuestion(item.question);
    setDraftAnswer(item.answer);
    setDraftCategory(item.category);
    setDraftEnabled(item.enabled);
    setFormErrors({});
    setEditorOpen(true);
  }

  function handleSaveDraft(e: FormEvent) {
    e.preventDefault();
    const errs: { question?: string; answer?: string } = {};
    if (!draftQuestion.trim()) errs.question = "Enter a clear question customers commonly ask.";
    if (!draftAnswer.trim()) errs.answer = "Provide a helpful answer for storefront visitors.";
    if (Object.keys(errs).length > 0) {
      setFormErrors(errs);
      notify.error("Please complete the required FAQ fields.");
      return;
    }

    let next: HelpFaqItem[];
    if (editingId) {
      next = faqs.map((f) =>
        f.id === editingId
          ? {
              ...f,
              question: draftQuestion.trim(),
              answer: draftAnswer.trim(),
              category: draftCategory,
              enabled: draftEnabled,
            }
          : f,
      );
    } else {
      const created: HelpFaqItem = {
        id: `faq-${Date.now()}`,
        question: draftQuestion.trim(),
        answer: draftAnswer.trim(),
        category: draftCategory,
        enabled: draftEnabled,
        sortOrder: faqs.length + 1,
      };
      next = [...faqs, created];
      setExpandedPreviewId(created.id);
    }

    setEditorOpen(false);
    void persistFaqs(next, editingId ? "FAQ updated & published." : "New FAQ added & published.");
  }

  function handleConfirmDelete() {
    if (!deleteTarget) return;
    const removedTitle = deleteTarget.question;
    const next = faqs
      .filter((f) => f.id !== deleteTarget.id)
      .map((item, idx) => ({ ...item, sortOrder: idx + 1 }));
    setDeleteTarget(null);
    void persistFaqs(next, `Removed "${removedTitle.slice(0, 42)}".`);
  }

  function handleResetSeeded() {
    setResetConfirmOpen(false);
    const seeded = SEEDED_STOREFRONT_FAQS.map((item, idx) => ({ ...item, sortOrder: idx + 1 }));
    setExpandedPreviewId(seeded[0]?.id ?? null);
    void persistFaqs(seeded, "Restored default storefront Help & FAQs.");
  }

  const storefrontUrl = storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/store";

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center text-[13.5px] font-medium text-muted">
        <RefreshCw className="mr-2 size-4 animate-spin text-accent" />
        Loading Help Center &amp; FAQ Studio...
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-20">
      {/* Page Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <HelpCircle className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">Help &amp; FAQs Studio</h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${
                  isDirty
                    ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200"
                }`}
              >
                <span className={`size-1.5 rounded-full ${isDirty ? "bg-amber-500" : "bg-emerald-500"}`} />
                {isDirty ? "Unsaved changes" : "Live synced"}
              </span>
            </div>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              Curate instant self-service answers shown in your Storefront Help Drawer &amp; Customer Profile. Drag to reorder, categorize, and preview live.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setResetConfirmOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RotateCcw className="size-3.5 text-muted" />
            Reset defaults
          </button>
          <a
            href={storefrontUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink hover:bg-surface-muted"
          >
            <ExternalLink className="size-3.5 text-muted" />
            Preview Store
          </a>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
          >
            <Plus className="size-4" />
            Add FAQ
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">Total FAQs</span>
            <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
              <HelpCircle className="size-4" />
            </span>
          </div>
          <div className="num mt-2 text-2xl font-bold tracking-tight text-ink">{faqs.length}</div>
          <p className="mt-0.5 text-[12px] text-muted">Questions authored in your studio</p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">Live on Storefront</span>
            <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Check className="size-4" />
            </span>
          </div>
          <div className="num mt-2 text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
            {liveCount}
          </div>
          <p className="mt-0.5 text-[12px] text-muted">
            {faqs.length - liveCount > 0 ? `${faqs.length - liveCount} currently paused` : "All FAQs visible to shoppers"}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">Active Categories</span>
            <span className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
              <Layers className="size-4" />
            </span>
          </div>
          <div className="num mt-2 text-2xl font-bold tracking-tight text-ink">
            {activeCategoriesCount}{" "}
            <span className="text-[13px] font-medium text-muted">/ {FAQ_CATEGORIES.length}</span>
          </div>
          <p className="mt-0.5 text-[12px] text-muted">Topics covered in customer help center</p>
        </div>
      </div>

      {/* Main Split Workspace: Left FAQ Manager + Right Live Interactive Storefront Help Preview */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* LEFT COLUMN (7 cols): Filters + Draggable FAQ Cards */}
        <div className="space-y-4 xl:col-span-7">
          {/* Filter & Search Toolbar */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search questions or answers..."
                  className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-9 text-[13.5px] text-ink outline-none focus:border-accent focus:bg-surface"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              <button
                type="button"
                disabled={saving || !isDirty}
                onClick={() => void persistFaqs(faqs)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-45 cursor-pointer"
              >
                <Save className="size-3.5" />
                <span>{saving ? "Saving..." : "Save Changes"}</span>
              </button>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(["All", ...FAQ_CATEGORIES] as const).map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer ${
                      active
                        ? "border-accent bg-accent text-accent-ink shadow-2xs"
                        : "border-line bg-surface-muted/50 text-ink hover:bg-surface-muted"
                    }`}
                  >
                    <span>{cat}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10.5px] ${
                        active ? "bg-white/20 text-accent-ink" : "bg-surface text-muted"
                      }`}
                    >
                      {categoryCounts[cat] ?? 0}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* FAQ Cards List */}
          {filteredFaqs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface py-14 px-6 text-center space-y-3">
              <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent">
                <HelpCircle className="size-6" />
              </div>
              <h3 className="text-[15px] font-semibold text-ink">
                {faqs.length === 0 ? "No FAQs configured yet" : "No matching FAQs found"}
              </h3>
              <p className="mx-auto max-w-sm text-[13px] text-muted">
                {faqs.length === 0
                  ? "Add answers to common questions about tracking, delivery slots, payments, and returns."
                  : "Try clearing your search or selecting another category pill."}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {faqs.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory("All");
                      setSearchQuery("");
                    }}
                    className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    Clear filters
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={openAddModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  <Plus className="size-4" /> Add FAQ
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {!canReorder ? (
                <div className="rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2 text-[12px] text-muted">
                  Switch to <strong className="font-semibold text-ink">All</strong> with an empty search to drag or reorder FAQs.
                </div>
              ) : null}

              {filteredFaqs.map((faq) => {
                const fullIndex = faqs.findIndex((f) => f.id === faq.id);
                const isDragging = draggedId === faq.id;
                const isDragOver = dragOverId === faq.id && draggedId !== faq.id;
                return (
                  <div
                    key={faq.id}
                    draggable={canReorder}
                    onDragStart={() => {
                      if (!canReorder) return;
                      setDraggedId(faq.id);
                    }}
                    onDragOver={(e) => {
                      if (!canReorder) return;
                      e.preventDefault();
                      setDragOverId(faq.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverId === faq.id) setDragOverId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (canReorder && draggedId) {
                        reorderByDrop(draggedId, faq.id);
                      }
                      setDraggedId(null);
                      setDragOverId(null);
                    }}
                    onDragEnd={() => {
                      setDraggedId(null);
                      setDragOverId(null);
                    }}
                    className={`group rounded-2xl border bg-surface p-4 shadow-2xs transition ${
                      isDragOver
                        ? "border-accent ring-2 ring-accent/20"
                        : isDragging
                          ? "opacity-50 border-accent"
                          : faq.enabled
                            ? "border-line hover:border-slate-300 dark:hover:border-slate-600"
                            : "border-line bg-surface-muted/35 opacity-75"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Drag Handle + Index */}
                      <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                        <div
                          title={canReorder ? "Drag to reorder" : "Clear filter to reorder"}
                          className={`grid size-7 place-items-center rounded-lg text-muted ${
                            canReorder ? "cursor-grab active:cursor-grabbing hover:bg-surface-muted hover:text-ink" : "opacity-35"
                          }`}
                        >
                          <GripVertical className="size-4" />
                        </div>
                        <span className="font-mono text-[10.5px] font-semibold text-muted">
                          #{fullIndex + 1}
                        </span>
                      </div>

                      {/* Content */}
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              CATEGORY_BADGE_STYLES[faq.category]
                            }`}
                          >
                            {faq.category}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              faq.enabled
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : "bg-slate-100 text-slate-600 dark:bg-zinc-900 dark:text-zinc-400"
                            }`}
                          >
                            <span
                              className={`size-1.5 rounded-full ${faq.enabled ? "bg-emerald-500" : "bg-slate-400"}`}
                            />
                            {faq.enabled ? "Live" : "Paused"}
                          </span>
                        </div>

                        <h3 className="text-[14.5px] font-semibold leading-snug text-ink">{faq.question}</h3>
                        <p className="text-[13px] leading-relaxed text-muted">{faq.answer}</p>
                      </div>

                      {/* Right Controls */}
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={faq.enabled}
                          title={faq.enabled ? "Hide from Storefront" : "Publish to Storefront"}
                          onClick={() => toggleFaqActive(faq.id)}
                          className={`relative inline-flex h-5.5 w-10 cursor-pointer items-center rounded-full transition-colors ${
                            faq.enabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                          }`}
                        >
                          <span
                            className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition-transform ${
                              faq.enabled ? "translate-x-5" : "translate-x-0.5"
                            }`}
                          />
                        </button>

                        <div className="flex items-center gap-1 pt-1">
                          <button
                            type="button"
                            disabled={!canReorder || fullIndex === 0}
                            onClick={() => moveFaq(faq.id, -1)}
                            title="Move up"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canReorder || fullIndex === faqs.length - 1}
                            onClick={() => moveFaq(faq.id, 1)}
                            title="Move down"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(faq)}
                            title="Edit FAQ"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-accent-soft hover:text-accent cursor-pointer"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(faq)}
                            title="Delete FAQ"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (5 cols): Live Interactive Storefront Help Preview */}
        <div className="xl:col-span-5 xl:sticky xl:top-16">
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
            {/* Preview Chrome Header */}
            <div className="flex items-center justify-between border-b border-line bg-surface-muted/40 px-4 py-3">
              <div className="flex items-center gap-2">
                <Eye className="size-4 text-accent" />
                <span className="text-[13px] font-semibold text-ink">Storefront Help Preview</span>
              </div>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                Interactive · {liveCount} live
              </span>
            </div>

            {/* Simulated Mobile/Drawer Help Center */}
            <div className="p-4 bg-bg/60">
              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-md">
                {/* Help Center Banner */}
                <div className="bg-accent px-5 py-5 text-accent-ink">
                  <div className="text-[11px] font-semibold uppercase tracking-wider opacity-85">
                    {storeName} Help Center
                  </div>
                  <h4 className="mt-1 text-[17px] font-bold tracking-tight">How can we help you today?</h4>
                  <div className="relative mt-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={previewSearch}
                      onChange={(e) => setPreviewSearch(e.target.value)}
                      placeholder="Search order help, refunds, delivery..."
                      className="h-9 w-full rounded-xl bg-white pl-8 pr-3 text-[12.5px] text-slate-900 placeholder:text-slate-400 outline-none shadow-2xs"
                    />
                  </div>
                </div>

                {/* Preview Category Chips */}
                <div className="flex gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5">
                  {(["All", ...FAQ_CATEGORIES] as const).map((cat) => {
                    const active = previewCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setPreviewCategory(cat)}
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                          active
                            ? "bg-accent text-accent-ink"
                            : "bg-surface-muted text-muted hover:text-ink"
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>

                {/* Interactive Accordion Items */}
                <div className="max-h-[400px] divide-y divide-line overflow-y-auto px-4">
                  {previewFaqs.length === 0 ? (
                    <div className="py-10 text-center text-[12.5px] text-muted">
                      No active FAQs match this filter.
                    </div>
                  ) : (
                    previewFaqs.map((faq) => {
                      const isOpen = expandedPreviewId === faq.id;
                      return (
                        <div key={faq.id} className="py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedPreviewId(isOpen ? null : faq.id)}
                            className="flex w-full items-start justify-between gap-2.5 text-left cursor-pointer"
                          >
                            <span className="text-[13px] font-semibold text-ink leading-snug">
                              {faq.question}
                            </span>
                            {isOpen ? (
                              <ChevronUp className="mt-0.5 size-4 shrink-0 text-accent" />
                            ) : (
                              <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted" />
                            )}
                          </button>
                          {isOpen ? (
                            <div className="mt-2 space-y-2 pr-4">
                              <p className="text-[12.5px] leading-relaxed text-muted">{faq.answer}</p>
                              <span
                                className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                  CATEGORY_BADGE_STYLES[faq.category]
                                }`}
                              >
                                {faq.category}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Store Support Contact Footer */}
                <div className="border-t border-line bg-surface-muted/40 px-4 py-3.5 space-y-2">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-ink">Still need help?</span>
                    <Link href="/online-store/settings?tab=contact" className="font-semibold text-accent hover:underline">
                      Edit contact info &rarr;
                    </Link>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11.5px] text-muted">
                    {contactMeta.supportPhone ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-ink">
                        <Phone className="size-3 text-accent" />
                        {contactMeta.supportPhone}
                      </span>
                    ) : null}
                    {contactMeta.whatsappNumber ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
                        <MessageCircle className="size-3" />
                        WhatsApp
                      </span>
                    ) : null}
                    {contactMeta.supportEmail ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-ink">
                        <Mail className="size-3 text-accent" />
                        {contactMeta.supportEmail}
                      </span>
                    ) : null}
                    {!contactMeta.supportPhone && !contactMeta.whatsappNumber && !contactMeta.supportEmail ? (
                      <span className="text-[11.5px] text-muted">
                        Add phone, WhatsApp or email in Online Store &rarr; Settings &rarr; Contact.
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Save Bar when Dirty */}
      {isDirty ? (
        <div className="fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-4 rounded-2xl border border-line bg-surface/95 px-5 py-3 shadow-xl backdrop-blur-md">
          <div className="text-[13px] font-semibold text-ink">You have unsaved FAQ changes</div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void persistFaqs(faqs)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Save className="size-3.5" />
            <span>{saving ? "Saving..." : "Save & Publish"}</span>
          </button>
        </div>
      ) : null}

      {/* Add / Edit FAQ Modal */}
      {editorOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink">
                  <HelpCircle className="size-5" />
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold text-ink">
                    {editingId ? "Edit FAQ" : "Add New Storefront FAQ"}
                  </h3>
                  <p className="text-[12.5px] text-muted">
                    Published immediately to your Storefront Help Drawer &amp; Customer Profile.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDraft} className="space-y-4">
              <div>
                <label className="block text-[13px] font-semibold text-ink">Category *</label>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as HelpFaqCategory)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-medium text-ink outline-none focus:border-accent"
                >
                  {FAQ_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-ink">Question *</label>
                <input
                  type="text"
                  value={draftQuestion}
                  onChange={(e) => {
                    setDraftQuestion(e.target.value);
                    if (formErrors.question) setFormErrors((prev) => ({ ...prev, question: undefined }));
                  }}
                  placeholder="e.g. How do I cancel or modify my order?"
                  className={`mt-1.5 h-10 w-full rounded-xl border bg-surface px-3.5 text-[13.5px] text-ink outline-none ${
                    formErrors.question ? "border-rose-400 focus:border-rose-500" : "border-line focus:border-accent"
                  }`}
                />
                <FieldError message={formErrors.question} />
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-ink">Answer *</label>
                <textarea
                  rows={4}
                  value={draftAnswer}
                  onChange={(e) => {
                    setDraftAnswer(e.target.value);
                    if (formErrors.answer) setFormErrors((prev) => ({ ...prev, answer: undefined }));
                  }}
                  placeholder="Write a clear, concise answer shoppers can act on immediately..."
                  className={`mt-1.5 w-full rounded-xl border bg-surface p-3.5 text-[13.5px] text-ink outline-none ${
                    formErrors.answer ? "border-rose-400 focus:border-rose-500" : "border-line focus:border-accent"
                  }`}
                />
                <FieldError message={formErrors.answer} />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-line bg-surface-muted/40 px-4 py-3">
                <div>
                  <div className="text-[13px] font-semibold text-ink">Visible on Storefront</div>
                  <div className="text-[12px] text-muted">Show this FAQ immediately to customers</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draftEnabled}
                  onClick={() => setDraftEnabled(!draftEnabled)}
                  className={`relative inline-flex h-6 w-11 cursor-pointer items-center rounded-full transition-colors ${
                    draftEnabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                      draftEnabled ? "translate-x-5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="h-10 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="size-4" />
                  <span>{editingId ? "Update & Publish" : "Add & Publish"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete Confirmation Modal */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-ink">Delete this FAQ?</h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-[13px] text-muted">
              &ldquo;<strong className="font-semibold text-ink">{deleteTarget.question}</strong>&rdquo; will be removed from your Storefront Help Center immediately.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmDelete}
                className="h-9 rounded-xl bg-rose-600 px-4 text-[13px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                Delete FAQ
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Reset Defaults Confirmation Modal */}
      {resetConfirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-ink">Restore default storefront FAQs?</h3>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-[13px] text-muted">
              This will replace your current FAQ list with the 6 recommended storefront Help questions covering tracking, missing items, payments, returns, delivery slots, and support.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleResetSeeded}
                className="h-9 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                Restore Defaults
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

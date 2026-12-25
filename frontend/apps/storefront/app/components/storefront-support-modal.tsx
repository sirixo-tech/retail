"use client";

import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  HelpCircle,
  LifeBuoy,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getThemePalette, type ThemePalette } from "../lib/storefront-client";

export interface StorefrontHelpFaq {
  id?: string;
  question: string;
  answer: string;
  category?: string;
  enabled?: boolean;
  sortOrder?: number;
}

const DEFAULT_RETAIL_FAQS: StorefrontHelpFaq[] = [
  {
    id: "faq-default-1",
    category: "Orders & Delivery",
    question: "How can I track my live order status?",
    answer:
      "Open the Track Order link from the store footer, navigation bar, or your Account page and enter your order number. Status updates automatically every 10 seconds from confirmation through delivery.",
  },
  {
    id: "faq-default-2",
    category: "Orders & Delivery",
    question: "How long does doorstep delivery usually take?",
    answer:
      "Delivery times depend on your selected time slot and distance from the store. Express orders are packed immediately after store confirmation, and you will see your assigned delivery partner details once dispatched.",
  },
  {
    id: "faq-default-3",
    category: "Payments & Refunds",
    question: "What payment methods are accepted?",
    answer:
      "You can pay online via UPI, cards, or supported payment gateways enabled by the store, or choose Cash on Delivery where available.",
  },
  {
    id: "faq-default-4",
    category: "Returns & Issues",
    question: "What if an item is missing, damaged, or wrong?",
    answer:
      "Open your order in Track Order or Account to submit a Return / Refund request, or switch to the Raise Ticket tab here with your order number so our store team can resolve it quickly.",
  },
];

export function resolveStorefrontFaqs(
  helpFaqs?: unknown,
  generalInquiries?: unknown,
): StorefrontHelpFaq[] {
  const fromHelp: StorefrontHelpFaq[] = [];
  if (Array.isArray(helpFaqs)) {
    helpFaqs.forEach((raw: any, idx) => {
      if (!raw || typeof raw !== "object" || raw.enabled === false) return;
      const q = String(raw.question ?? raw.title ?? "").trim();
      const a = String(raw.answer ?? raw.body ?? raw.content ?? "").trim();
      if (!q || !a) return;
      fromHelp.push({
        id: String(raw.id || `faq-${idx}`),
        question: q,
        answer: a,
        category: String(raw.category || "").trim() || "General",
        enabled: true,
        sortOrder: typeof raw.sortOrder === "number" ? raw.sortOrder : idx,
      });
    });
  }
  if (fromHelp.length > 0) {
    return fromHelp.sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0));
  }

  // Fallback to contact.generalInquiries (array or text)
  const fromInquiries: StorefrontHelpFaq[] = [];
  if (Array.isArray(generalInquiries)) {
    generalInquiries.forEach((raw: any, idx) => {
      if (!raw || typeof raw !== "object" || raw.enabled === false) return;
      const q = String(raw.question ?? raw.title ?? "").trim();
      const a = String(raw.answer ?? raw.body ?? raw.content ?? "").trim();
      if (!q || !a) return;
      fromInquiries.push({
        id: String(raw.id || `inq-${idx}`),
        question: q,
        answer: a,
        category: String(raw.category || "").trim() || "General",
        enabled: true,
        sortOrder: idx,
      });
    });
  } else if (typeof generalInquiries === "string" && generalInquiries.trim()) {
    const blocks = generalInquiries.trim().split(/\n{2,}/);
    blocks.forEach((blk, idx) => {
      const lines = blk.split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length >= 2) {
        const q = lines[0].replace(/^Q[:.)\s-]+/i, "").trim();
        const a = lines.slice(1).join(" ").replace(/^A[:.)\s-]+/i, "").trim();
        if (q && a) {
          fromInquiries.push({ id: `inq-txt-${idx}`, question: q, answer: a, category: "General", enabled: true });
        }
      } else if (lines.length === 1) {
        fromInquiries.push({
          id: `inq-txt-${idx}`,
          question: "Store Information & Inquiries",
          answer: lines[0],
          category: "General",
          enabled: true,
        });
      }
    });
  }
  if (fromInquiries.length > 0) return fromInquiries;

  return DEFAULT_RETAIL_FAQS;
}

interface SupportCategory {
  key: string;
  label: string;
  description: string;
  requires_order_hint?: boolean;
  sub_issues?: string[];
}

interface TicketMessage {
  id: string;
  sender_type: string;
  sender_name: string;
  body: string;
  created_at: string;
}

interface SupportTicketRow {
  id: string;
  ticket_number: string;
  handler_level: string;
  category: string;
  category_label: string;
  sub_category?: string | null;
  subject: string;
  description: string;
  priority: string;
  status: string;
  requester_phone?: string | null;
  order_number?: string | null;
  resolution_summary?: string | null;
  public_tracking_token?: string | null;
  messages?: TicketMessage[];
  created_at: string;
  updated_at: string;
}

const FALLBACK_CATEGORIES: SupportCategory[] = [
  {
    key: "order_issue",
    label: "Order Status & Delay",
    description: "Order delay, packing update, or invoice question.",
    requires_order_hint: true,
    sub_issues: ["Order delayed", "Update delivery details", "Invoice / bill question"],
  },
  {
    key: "delivery_issue",
    label: "Delivery & Rider",
    description: "Rider unreachable, address help, or delivery slot change.",
    requires_order_hint: true,
    sub_issues: ["Rider unreachable", "Marked delivered, not received", "Change delivery slot"],
  },
  {
    key: "item_quality",
    label: "Missing, Damaged or Wrong Item",
    description: "Missing product, damaged item, or wrong item delivered.",
    requires_order_hint: true,
    sub_issues: ["Missing item", "Damaged item", "Wrong item received"],
  },
  {
    key: "payment_refund",
    label: "Payment & Refund",
    description: "Amount debited without order confirmation, or refund status.",
    sub_issues: ["Payment debited, order failed", "Refund status", "Coupon issue"],
  },
  {
    key: "returns_exchange",
    label: "Returns & Exchange",
    description: "Return request, replacement, or size exchange.",
    requires_order_hint: true,
    sub_issues: ["Request return", "Size / item exchange", "Replacement update"],
  },
  {
    key: "other",
    label: "General Help & Feedback",
    description: "Product enquiry, account help, or store feedback.",
    sub_issues: ["Product availability", "Account / login help", "Store feedback"],
  },
];

function statusStyle(status: string, isDark: boolean): { label: string; cls: string } {
  switch (status) {
    case "resolved":
    case "closed":
      return {
        label: status === "closed" ? "Closed" : "Resolved",
        cls: isDark
          ? "bg-emerald-950/60 text-emerald-300 border-emerald-800/70"
          : "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "escalated":
      return {
        label: "Escalated",
        cls: isDark
          ? "bg-amber-950/60 text-amber-300 border-amber-800/70"
          : "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "waiting_customer":
      return {
        label: "Store Replied",
        cls: isDark
          ? "bg-indigo-950/60 text-indigo-300 border-indigo-800/70"
          : "bg-indigo-50 text-indigo-700 border-indigo-200",
      };
    case "in_progress":
      return {
        label: "In Progress",
        cls: isDark
          ? "bg-sky-950/60 text-sky-300 border-sky-800/70"
          : "bg-sky-50 text-sky-700 border-sky-200",
      };
    default:
      return {
        label: "Open",
        cls: isDark
          ? "bg-amber-950/50 text-amber-300 border-amber-800/60"
          : "bg-orange-50 text-orange-700 border-orange-200",
      };
  }
}

export function StorefrontSupportModal({
  isOpen,
  onClose,
  slug,
  storeName,
  primaryColor = "var(--sf-primary-cta, var(--sf-primary))",
  palette: providedPalette,
  customerName = "",
  customerPhone = "",
  customerEmail = "",
  recentOrderNumbers = [],
  helpFaqs,
  generalInquiries,
  initialTab = "faqs",
  supportAiEnabled = true,
}: {
  isOpen: boolean;
  onClose: () => void;
  slug: string;
  storeName: string;
  primaryColor?: string;
  palette?: ThemePalette;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  recentOrderNumbers?: string[];
  helpFaqs?: StorefrontHelpFaq[] | null;
  generalInquiries?: unknown;
  initialTab?: "faqs" | "ai" | "raise" | "track";
  supportAiEnabled?: boolean;
}) {
  const palette: ThemePalette = providedPalette ?? {
    ...getThemePalette("default", false),
    primary: primaryColor,
  };

  const [tab, setTab] = useState<"faqs" | "ai" | "raise" | "track">(
    initialTab === "ai" && !supportAiEnabled ? "faqs" : initialTab,
  );
  const [categories, setCategories] = useState<SupportCategory[]>(FALLBACK_CATEGORIES);

  useEffect(() => {
    if (!supportAiEnabled && tab === "ai") {
      setTab("faqs");
    }
  }, [supportAiEnabled, tab]);

  // FAQs state
  const resolvedFaqs = useMemo(
    () => resolveStorefrontFaqs(helpFaqs, generalInquiries),
    [helpFaqs, generalInquiries],
  );
  const [faqQuery, setFaqQuery] = useState("");
  const [faqCategory, setFaqCategory] = useState<string>("All");
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);

  const faqCategories = useMemo(() => {
    const set = new Set<string>();
    resolvedFaqs.forEach((f) => {
      if (f.category) set.add(f.category);
    });
    return Array.from(set);
  }, [resolvedFaqs]);

  const filteredFaqs = useMemo(() => {
    const q = faqQuery.trim().toLowerCase();
    return resolvedFaqs.filter((f) => {
      if (faqCategory !== "All" && (f.category || "General") !== faqCategory) return false;
      if (!q) return true;
      return (
        f.question.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        (f.category || "").toLowerCase().includes(q)
      );
    });
  }, [resolvedFaqs, faqQuery, faqCategory]);

  useEffect(() => {
    if (resolvedFaqs.length > 0 && openFaqId === null) {
      setOpenFaqId(resolvedFaqs[0]?.id ?? null);
    }
  }, [resolvedFaqs, openFaqId]);

  // Quick Help AI state
  const [aiMessages, setAiMessages] = useState<
    {
      id: string;
      role: "user" | "assistant";
      text: string;
      order?: { number: string; status: string; total_paise?: number } | null;
      suggestTicket?: boolean;
      recommendedCategory?: string | null;
    }[]
  >([]);
  const [aiInput, setAiInput] = useState("");
  const [aiOrderNumber, setAiOrderNumber] = useState(recentOrderNumbers[0] || "");
  const [aiLoading, setAiLoading] = useState(false);

  // Raise Ticket state
  const [selectedCat, setSelectedCat] = useState<string>("order_issue");
  const [subCategory, setSubCategory] = useState<string>("");
  const [reqName, setReqName] = useState(customerName);
  const [reqPhone, setReqPhone] = useState(customerPhone);
  const [reqEmail, setReqEmail] = useState(customerEmail);
  const [editingContact, setEditingContact] = useState(false);
  const [orderNumber, setOrderNumber] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = useState<SupportTicketRow | null>(null);

  // My Tickets state
  const [lookupQuery, setLookupQuery] = useState(customerPhone);
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicketRow | null>(null);
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);

  useEffect(() => {
    if (customerName && !reqName) setReqName(customerName);
    if (customerPhone) {
      if (!reqPhone) setReqPhone(customerPhone);
      if (!lookupQuery) setLookupQuery(customerPhone);
    }
    if (customerEmail && !reqEmail) setReqEmail(customerEmail);
  }, [customerName, customerPhone, customerEmail, reqName, reqPhone, reqEmail, lookupQuery]);

  useEffect(() => {
    if (!isOpen || !slug) return;
    void fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/support/categories`, {
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (Array.isArray(b?.data?.categories) && b.data.categories.length > 0) {
          setCategories(b.data.categories);
        }
      })
      .catch(() => {});
  }, [isOpen, slug]);

  const runLookup = useCallback(
    async (overrideInput?: string) => {
      const raw = (overrideInput ?? lookupQuery).trim();
      if (!raw) return;
      setLoadingLookup(true);
      try {
        const qs = new URLSearchParams();
        if (/^TKT-/i.test(raw)) {
          qs.set("ticket_number", raw.toUpperCase());
        } else {
          qs.set("phone", raw);
        }
        const res = await fetch(
          `/api/v1/public/stores/${encodeURIComponent(slug)}/support/tickets/lookup?${qs.toString()}`,
          { headers: { Accept: "application/json" } },
        );
        if (res.ok) {
          const body = await res.json();
          const rows = (Array.isArray(body?.data?.tickets) ? body.data.tickets : []) as SupportTicketRow[];
          setTickets(rows);
        }
      } finally {
        setLoadingLookup(false);
      }
    },
    [lookupQuery, slug],
  );

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitErr(null);
    if (!reqName.trim() || !reqPhone.trim() || !subject.trim() || !description.trim()) {
      setSubmitErr("Please fill in your name, mobile number, subject, and details.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/support/tickets`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          requester_name: reqName.trim(),
          requester_phone: reqPhone.trim(),
          requester_email: reqEmail.trim() || undefined,
          category: selectedCat,
          sub_category: subCategory || undefined,
          order_number: orderNumber.trim() || undefined,
          priority: selectedCat === "payment_refund" ? "high" : "medium",
          subject: subject.trim(),
          description: description.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitErr(body?.error?.message || "Could not submit your support request.");
        return;
      }
      const created = body.data as SupportTicketRow;
      setCreatedTicket(created);
      setLookupQuery(reqPhone.trim());
      setSubject("");
      setDescription("");
      setOrderNumber("");
    } catch {
      setSubmitErr("Network error submitting request. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCustomerReply = async () => {
    if (!selectedTicket || !replyText.trim()) return;
    setSendingReply(true);
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(slug)}/support/tickets/${encodeURIComponent(selectedTicket.ticket_number)}/messages`,
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            body: replyText.trim(),
            phone: reqPhone.trim() || lookupQuery.trim(),
            token: selectedTicket.public_tracking_token || undefined,
          }),
        },
      );
      if (res.ok) {
        const body = await res.json();
        const updated = body.data as SupportTicketRow;
        setSelectedTicket(updated);
        setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setReplyText("");
      }
    } finally {
      setSendingReply(false);
    }
  };

  const askSupportAi = async (preset?: string) => {
    if (!supportAiEnabled) return;
    const q = (preset ?? aiInput).trim();
    if (!q || aiLoading) return;
    if (!preset) setAiInput("");

    const priorHistory = aiMessages.slice(-6).map((m) => ({ role: m.role, content: m.text }));
    const userEntry = { id: `${Date.now()}-u`, role: "user" as const, text: q };
    const nextHistory = [...aiMessages, userEntry];
    setAiMessages(nextHistory);
    setAiLoading(true);
    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(slug)}/support/ai`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          message: q,
          order_number: (aiOrderNumber || orderNumber).trim() || undefined,
          phone: (reqPhone || customerPhone).trim() || undefined,
          history: priorHistory,
        }),
      });
      const body = await res.json().catch(() => ({}));
      const reply =
        body?.data?.reply ||
        body?.error?.message ||
        "I couldn't check that right now. You can raise a ticket and our store team will help shortly.";
      setAiMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: "assistant",
          text: reply,
          order: body?.data?.order ?? null,
          suggestTicket: Boolean(body?.data?.suggest_ticket),
          recommendedCategory: body?.data?.recommended_category ?? null,
        },
      ]);
    } catch {
      setAiMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: "assistant",
          text: "Could not reach Help AI right now. Switch to Raise Ticket to contact store support directly.",
          suggestTicket: true,
        },
      ]);
    } finally {
      setAiLoading(false);
    }
  };

  const handoffAiToTicket = (recommendedCategory?: string | null) => {
    if (recommendedCategory && categories.some((c) => c.key === recommendedCategory)) {
      setSelectedCat(recommendedCategory);
    }
    if (aiOrderNumber && !orderNumber) {
      setOrderNumber(aiOrderNumber);
    }
    const transcriptSummary = aiMessages
      .slice(-4)
      .map((m) => `${m.role === "user" ? "Customer" : "Help"}: ${m.text}`)
      .join("\n");
    if (transcriptSummary && !description.trim()) {
      setDescription(transcriptSummary);
    }
    if (!subject.trim()) {
      const lastUser = [...aiMessages].reverse().find((m) => m.role === "user")?.text;
      if (lastUser) setSubject(lastUser.slice(0, 90));
    }
    setCreatedTicket(null);
    setTab("raise");
  };

  if (!isOpen) return null;

  const activeCategoryMeta = categories.find((c) => c.key === selectedCat) ?? categories[0]!;
  const hasSavedContact = Boolean(reqName.trim() && reqPhone.trim());

  return (
    <div
      className="fixed inset-0 z-[135] flex items-end justify-end bg-black/55 sm:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-labelledby="support-drawer-heading"
    >
      <div className="flex-1" onClick={onClose} />
      <aside
        className="relative flex h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border-t shadow-2xl sf-sheet-in sm:h-full sm:max-w-[484px] sm:rounded-none sm:border-l sm:border-t-0"
        style={{ backgroundColor: palette.canvas, borderColor: palette.border, color: palette.text }}
      >
        {/* Clean Header */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3.5"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="grid size-9.5 shrink-0 place-items-center rounded-xl shadow-2xs"
              style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
            >
              <LifeBuoy className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 id="support-drawer-heading" className="truncate text-[15.5px] font-extrabold leading-tight" style={{ color: palette.text }}>
                Help &amp; Support
              </h2>
              <p className="truncate text-[11.5px] font-medium" style={{ color: palette.muted }}>
                {storeName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className="grid size-8.5 shrink-0 place-items-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.surfaceAlt, color: palette.text }}
          >
            <X className="size-4.5" />
          </button>
        </div>

        {/* Clean Tab Switcher: FAQs & Help | (optional Quick Help AI) | Raise Ticket | My Tickets */}
        <div
          className={`grid shrink-0 ${supportAiEnabled ? "grid-cols-4" : "grid-cols-3"} gap-1.5 border-b px-3.5 py-2.5`}
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          {(
            [
              { id: "faqs" as const, label: "FAQs", icon: HelpCircle },
              ...(supportAiEnabled ? [{ id: "ai" as const, label: "Quick Help", icon: Bot }] : []),
              { id: "raise" as const, label: "Ticket", icon: MessageSquare },
              { id: "track" as const, label: tickets.length > 0 ? `(${tickets.length})` : "Status", icon: Package },
            ]
          ).map((t) => {
            const active = tab === t.id;
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id === "raise") setCreatedTicket(null);
                  if (t.id === "track") {
                    setSelectedTicket(null);
                    if (lookupQuery.trim()) void runLookup();
                  }
                }}
                className="inline-flex items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[11.5px] font-bold transition cursor-pointer"
                style={{
                  borderColor: active ? palette.primary : "transparent",
                  backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                  color: active ? palette.primary : palette.muted,
                }}
              >
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === "faqs" ? (
            <div className="space-y-3.5">
              {/* Search FAQs */}
              <div
                className="relative flex items-center rounded-xl border px-3"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                <Search className="size-4 shrink-0" style={{ color: palette.muted }} />
                <input
                  type="text"
                  value={faqQuery}
                  onChange={(e) => setFaqQuery(e.target.value)}
                  placeholder="Search FAQs & help topics..."
                  className="h-10 w-full bg-transparent px-2.5 text-[12.5px] outline-none"
                  style={{ color: palette.text }}
                />
                {faqQuery ? (
                  <button
                    type="button"
                    onClick={() => setFaqQuery("")}
                    aria-label="Clear FAQ search"
                    className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>

              {/* Category filter pills */}
              {faqCategories.length > 1 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {["All", ...faqCategories].map((cat) => {
                    const active = faqCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setFaqCategory(cat)}
                        className="shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer"
                        style={{
                          borderColor: active ? palette.primary : palette.border,
                          backgroundColor: active ? palette.primarySoft : palette.surface,
                          color: active ? palette.primary : palette.muted,
                        }}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Collapsible FAQ Accordion */}
              {filteredFaqs.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed p-6 text-center space-y-2"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <p className="text-[12.5px] font-semibold" style={{ color: palette.text }}>
                    No matching FAQs found
                  </p>
                  <p className="text-[11.5px]" style={{ color: palette.muted }}>
                    {supportAiEnabled
                      ? "Ask our Quick Help assistant or raise a support ticket and we'll help right away."
                      : "Raise a support ticket and our store team will help right away."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredFaqs.map((faq, idx) => {
                    const key = faq.id || `faq-${idx}`;
                    const expanded = openFaqId === key;
                    return (
                      <div
                        key={key}
                        className="overflow-hidden rounded-2xl border transition"
                        style={{
                          borderColor: expanded ? palette.primary : palette.border,
                          backgroundColor: palette.surface,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setOpenFaqId(expanded ? null : key)}
                          aria-expanded={expanded}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left cursor-pointer"
                        >
                          <div className="min-w-0">
                            {faq.category ? (
                              <span
                                className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider"
                                style={{ color: palette.primary }}
                              >
                                {faq.category}
                              </span>
                            ) : null}
                            <span
                              className="block text-[13px] font-bold leading-snug"
                              style={{ color: palette.text }}
                            >
                              {faq.question}
                            </span>
                          </div>
                          <ChevronDown
                            className={`size-4 shrink-0 transition-transform duration-200 ${
                              expanded ? "rotate-180" : ""
                            }`}
                            style={{ color: palette.muted }}
                          />
                        </button>
                        {expanded ? (
                          <div
                            className="border-t px-3.5 py-3 text-[12.5px] leading-relaxed whitespace-pre-line"
                            style={{
                              borderColor: palette.border,
                              backgroundColor: palette.surfaceAlt,
                              color: palette.text,
                            }}
                          >
                            {faq.answer}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Escalation CTA card */}
              <div
                className="rounded-2xl border p-3.5 space-y-2.5"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                <div className="text-[12px] font-bold" style={{ color: palette.text }}>
                  Still need help with an order?
                </div>
                <div className={`grid ${supportAiEnabled ? "grid-cols-2" : "grid-cols-1"} gap-2`}>
                  {supportAiEnabled ? (
                    <button
                      type="button"
                      onClick={() => setTab("ai")}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border text-[12px] font-bold transition hover:opacity-90 cursor-pointer"
                      style={{
                        borderColor: palette.primary,
                        backgroundColor: palette.primarySoft,
                        color: palette.primary,
                      }}
                    >
                      <Bot className="size-3.5" />
                      <span>Ask Quick Help</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setCreatedTicket(null);
                      setTab("raise");
                    }}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-[12px] font-bold transition hover:opacity-95 cursor-pointer"
                    style={{
                      backgroundColor: palette.primary,
                      color: palette.primaryInk,
                    }}
                  >
                    <MessageSquare className="size-3.5" />
                    <span>Raise Ticket</span>
                  </button>
                </div>
              </div>
            </div>
          ) : tab === "ai" && supportAiEnabled ? (
            <div className="flex h-full flex-col gap-3.5">
              {/* Compact Recent Order Strip (if customer has recent orders) */}
              {recentOrderNumbers.length > 0 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  <span className="shrink-0 text-[11px] font-bold" style={{ color: palette.muted }}>
                    Order:
                  </span>
                  {recentOrderNumbers.slice(0, 4).map((num) => {
                    const active = aiOrderNumber === num;
                    return (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setAiOrderNumber(active ? "" : num)}
                        className="shrink-0 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold transition cursor-pointer"
                        style={{
                          borderColor: active ? palette.primary : palette.border,
                          backgroundColor: active ? palette.primarySoft : palette.surface,
                          color: active ? palette.primary : palette.text,
                        }}
                      >
                        #{num}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Clean Quick Topics (shown before chat begins) */}
              {aiMessages.length === 0 ? (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                    Common questions
                  </div>
                  <div className="space-y-2">
                    {[
                      "Where is my order right now?",
                      "Items are missing or damaged in my delivery",
                      "Payment was debited but order did not confirm",
                      "How do I request a return or refund?",
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void askSupportAi(prompt)}
                        className="flex w-full items-center justify-between gap-2 rounded-2xl border px-3.5 py-3 text-left text-[12.5px] font-semibold transition hover:opacity-90 cursor-pointer"
                        style={{
                          borderColor: palette.border,
                          backgroundColor: palette.surface,
                          color: palette.text,
                        }}
                      >
                        <span>{prompt}</span>
                        <ChevronRight className="size-4 shrink-0" style={{ color: palette.muted }} />
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Chat Thread */}
              <div className="flex-1 space-y-2.5 overflow-y-auto">
                {aiMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-2xl p-3.5 text-[12.5px] leading-relaxed ${
                      msg.role === "user" ? "ml-10" : "mr-6 border space-y-2.5"
                    }`}
                    style={
                      msg.role === "user"
                        ? { backgroundColor: palette.primary, color: palette.primaryInk }
                        : {
                            backgroundColor: palette.surface,
                            borderColor: palette.border,
                            color: palette.text,
                          }
                    }
                  >
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                    {msg.order ? (
                      <div
                        className="flex items-center justify-between rounded-xl border px-3 py-2 text-[11.5px]"
                        style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt }}
                      >
                        <span className="font-mono font-bold">#{msg.order.number}</span>
                        <span
                          className="rounded-full px-2 py-0.5 font-bold capitalize"
                          style={{ backgroundColor: palette.successSoft, color: palette.success }}
                        >
                          {String(msg.order.status || "").replaceAll("_", " ")}
                        </span>
                      </div>
                    ) : null}
                    {msg.role === "assistant" && msg.suggestTicket ? (
                      <button
                        type="button"
                        onClick={() => handoffAiToTicket(msg.recommendedCategory)}
                        className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11.5px] font-bold cursor-pointer"
                        style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                      >
                        <span>Create Support Ticket</span>
                        <ChevronRight className="size-3.5" />
                      </button>
                    ) : null}
                  </div>
                ))}
                {aiLoading ? (
                  <div
                    className="mr-8 rounded-2xl border p-3 text-[12px]"
                    style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.muted }}
                  >
                    Checking store &amp; order details…
                  </div>
                ) : null}
              </div>

              {/* Clean Ask Input */}
              <div className="space-y-2 border-t pt-3" style={{ borderColor: palette.border }}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void askSupportAi();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                    placeholder="Ask about an order, refund, or delivery…"
                    className="h-10.5 flex-1 rounded-xl border px-3.5 text-[12.5px] outline-none"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surface,
                      color: palette.text,
                    }}
                  />
                  <button
                    type="submit"
                    disabled={aiLoading || !aiInput.trim()}
                    aria-label="Send question"
                    className="grid size-10.5 shrink-0 place-items-center rounded-xl disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <Send className="size-4" />
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => handoffAiToTicket()}
                  className="block w-full text-center text-[11.5px] font-semibold hover:underline cursor-pointer"
                  style={{ color: palette.muted }}
                >
                  Need store team assistance? Raise a support ticket →
                </button>
              </div>
            </div>
          ) : tab === "raise" ? (
            createdTicket ? (
              <div
                className="rounded-2xl border p-6 text-center space-y-4"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                <div
                  className="mx-auto grid size-12 place-items-center rounded-2xl"
                  style={{ backgroundColor: palette.successSoft, color: palette.success }}
                >
                  <CheckCircle2 className="size-6" />
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.success }}>
                    Request Submitted
                  </div>
                  <div className="mt-1 font-mono text-[20px] font-extrabold" style={{ color: palette.text }}>
                    {createdTicket.ticket_number}
                  </div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: palette.muted }}>
                    Our team received your request and will reply shortly.
                  </p>
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTab("track");
                      setSelectedTicket(createdTicket);
                      void runLookup(createdTicket.requester_phone || lookupQuery);
                    }}
                    className="h-11 w-full rounded-xl text-[13px] font-bold cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    Track This Ticket
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatedTicket(null)}
                    className="h-10 w-full rounded-xl border text-[12.5px] font-semibold cursor-pointer"
                    style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt, color: palette.text }}
                  >
                    Raise Another Request
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSubmitTicket(e)}
                className="rounded-2xl border p-4 space-y-4"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                {submitErr ? (
                  <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-[12px] font-medium text-rose-700">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{submitErr}</span>
                  </div>
                ) : null}

                {/* 1. Compact Topic Dropdown + Sub-issue Chips */}
                <div className="space-y-2">
                  <label className="block text-[12px] font-bold" style={{ color: palette.text }}>
                    Topic
                  </label>
                  <select
                    value={selectedCat}
                    onChange={(e) => {
                      setSelectedCat(e.target.value);
                      setSubCategory("");
                    }}
                    className="h-10.5 w-full rounded-xl border px-3 text-[13px] font-semibold outline-none cursor-pointer"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surfaceAlt,
                      color: palette.text,
                    }}
                  >
                    {categories.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.label}
                      </option>
                    ))}
                  </select>

                  {activeCategoryMeta?.sub_issues && activeCategoryMeta.sub_issues.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {activeCategoryMeta.sub_issues.map((sub) => {
                        const active = subCategory === sub;
                        return (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => {
                              setSubCategory(active ? "" : sub);
                              if (!active && !subject.trim()) setSubject(sub);
                            }}
                            className="rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer"
                            style={{
                              borderColor: active ? palette.primary : palette.border,
                              backgroundColor: active ? palette.primarySoft : palette.surfaceAlt,
                              color: active ? palette.primary : palette.muted,
                            }}
                          >
                            {sub}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>

                {/* 2. Optional Order Selector */}
                {activeCategoryMeta?.requires_order_hint || recentOrderNumbers.length > 0 ? (
                  <div className="space-y-1.5">
                    <label className="block text-[12px] font-bold" style={{ color: palette.text }}>
                      Order Number <span className="font-normal opacity-60">(optional)</span>
                    </label>
                    <input
                      value={orderNumber}
                      onChange={(e) => setOrderNumber(e.target.value.toUpperCase())}
                      placeholder="e.g. ORD-2026-0041"
                      className="h-10 w-full rounded-xl border px-3 font-mono text-[12.5px] outline-none"
                      style={{
                        borderColor: palette.border,
                        backgroundColor: palette.surfaceAlt,
                        color: palette.text,
                      }}
                    />
                    {recentOrderNumbers.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {recentOrderNumbers.slice(0, 3).map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setOrderNumber(num)}
                            className="rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-bold cursor-pointer"
                            style={{
                              borderColor: orderNumber === num ? palette.primary : palette.border,
                              backgroundColor: orderNumber === num ? palette.primarySoft : palette.surfaceAlt,
                              color: orderNumber === num ? palette.primary : palette.muted,
                            }}
                          >
                            #{num}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* 3. Smart Contact Row (Compact if already signed in!) */}
                {hasSavedContact && !editingContact ? (
                  <div
                    className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]"
                    style={{ borderColor: palette.border, backgroundColor: palette.surfaceAlt }}
                  >
                    <div className="min-w-0 truncate">
                      <span style={{ color: palette.muted }}>Contact: </span>
                      <strong style={{ color: palette.text }}>
                        {reqName} · {reqPhone}
                      </strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingContact(true)}
                      className="inline-flex shrink-0 items-center gap-1 text-[11.5px] font-bold cursor-pointer"
                      style={{ color: palette.primary }}
                    >
                      <Edit3 className="size-3" />
                      Edit
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-bold" style={{ color: palette.text }}>
                        Your Name *
                      </label>
                      <input
                        required
                        value={reqName}
                        onChange={(e) => setReqName(e.target.value)}
                        placeholder="Full name"
                        className="h-10 w-full rounded-xl border px-3 text-[12.5px] outline-none"
                        style={{
                          borderColor: palette.border,
                          backgroundColor: palette.surfaceAlt,
                          color: palette.text,
                        }}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-bold" style={{ color: palette.text }}>
                        Mobile Number *
                      </label>
                      <input
                        required
                        value={reqPhone}
                        onChange={(e) => setReqPhone(e.target.value)}
                        placeholder="10-digit mobile"
                        className="h-10 w-full rounded-xl border px-3 text-[12.5px] outline-none"
                        style={{
                          borderColor: palette.border,
                          backgroundColor: palette.surfaceAlt,
                          color: palette.text,
                        }}
                      />
                    </div>
                  </div>
                )}

                {/* 4. Subject + Message */}
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-bold" style={{ color: palette.text }}>
                    Subject *
                  </label>
                  <input
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Short summary of your issue"
                    className="h-10 w-full rounded-xl border px-3 text-[12.5px] outline-none"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surfaceAlt,
                      color: palette.text,
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[12px] font-bold" style={{ color: palette.text }}>
                    Details *
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Share item names, issue details, or payment reference..."
                    className="w-full rounded-xl border p-3 text-[12.5px] outline-none"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surfaceAlt,
                      color: palette.text,
                    }}
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[13.5px] font-extrabold shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  <Send className="size-4" />
                  <span>{submitting ? "Submitting…" : "Submit Request"}</span>
                </button>
              </form>
            )
          ) : selectedTicket ? (
            /* Focused Single Ticket Conversation View */
            <div className="flex h-full flex-col gap-3">
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="inline-flex items-center gap-1.5 self-start text-[12px] font-bold hover:underline cursor-pointer"
                style={{ color: palette.primary }}
              >
                <ArrowLeft className="size-3.5" />
                Back to my tickets
              </button>

              <div
                className="rounded-2xl border p-3.5 space-y-1.5"
                style={{ borderColor: palette.border, backgroundColor: palette.surface }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11.5px] font-bold" style={{ color: palette.muted }}>
                    {selectedTicket.ticket_number}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                      statusStyle(selectedTicket.status, palette.isDark).cls
                    }`}
                  >
                    {statusStyle(selectedTicket.status, palette.isDark).label}
                  </span>
                </div>
                <h3 className="text-[14px] font-extrabold" style={{ color: palette.text }}>
                  {selectedTicket.subject}
                </h3>
                <p className="text-[11.5px]" style={{ color: palette.muted }}>
                  {selectedTicket.category_label}
                  {selectedTicket.order_number ? ` · #${selectedTicket.order_number}` : ""}
                </p>
                {selectedTicket.handler_level === "platform" ? (
                  <div
                    className="mt-1.5 inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold"
                    style={{ backgroundColor: palette.primarySoft, color: palette.primary }}
                  >
                    <ShieldCheck className="size-3.5" />
                    Priority platform support
                  </div>
                ) : null}
                {selectedTicket.resolution_summary ? (
                  <div
                    className="mt-2 rounded-xl px-3 py-2 text-[12px]"
                    style={{ backgroundColor: palette.successSoft, color: palette.success }}
                  >
                    <strong>Resolution:</strong> {selectedTicket.resolution_summary}
                  </div>
                ) : null}
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {(selectedTicket.messages ?? []).map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-2xl p-3 text-[12.5px] ${
                      m.sender_type === "customer" ? "ml-8" : "mr-6 border"
                    }`}
                    style={
                      m.sender_type === "customer"
                        ? { backgroundColor: palette.primary, color: palette.primaryInk }
                        : {
                            backgroundColor: palette.surface,
                            borderColor: palette.border,
                            color: palette.text,
                          }
                    }
                  >
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px] opacity-75">
                      <span className="font-bold">{m.sender_name}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-2.5" />
                        {m.created_at.slice(0, 16)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                  </div>
                ))}
              </div>

              {selectedTicket.status !== "closed" ? (
                <div className="flex items-center gap-2 border-t pt-3" style={{ borderColor: palette.border }}>
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a reply…"
                    className="h-10 flex-1 rounded-xl border px-3 text-[12.5px] outline-none"
                    style={{
                      borderColor: palette.border,
                      backgroundColor: palette.surface,
                      color: palette.text,
                    }}
                  />
                  <button
                    type="button"
                    disabled={sendingReply || !replyText.trim()}
                    onClick={() => void handleCustomerReply()}
                    className="grid size-10 shrink-0 place-items-center rounded-xl disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                  >
                    <Send className="size-4" />
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            /* Clean My Tickets List View */
            <div className="space-y-3.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runLookup();
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder="Mobile number or Ticket #"
                  className="h-10 flex-1 rounded-xl border px-3 text-[12.5px] outline-none"
                  style={{
                    borderColor: palette.border,
                    backgroundColor: palette.surface,
                    color: palette.text,
                  }}
                />
                <button
                  type="submit"
                  disabled={loadingLookup || !lookupQuery.trim()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  {loadingLookup ? <RefreshCw className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
                  <span>Find</span>
                </button>
              </form>

              {tickets.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed p-10 text-center space-y-2"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                >
                  <Package className="mx-auto size-7 opacity-40" />
                  <p className="text-[12.5px] font-semibold" style={{ color: palette.muted }}>
                    {loadingLookup
                      ? "Looking up your tickets…"
                      : "No support tickets found yet."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {tickets.map((t) => {
                    const st = statusStyle(t.status, palette.isDark);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTicket(t)}
                        className="w-full rounded-2xl border p-3.5 text-left transition hover:opacity-90 cursor-pointer"
                        style={{ borderColor: palette.border, backgroundColor: palette.surface }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold" style={{ color: palette.muted }}>
                            {t.ticket_number}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                            {st.label}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[13px] font-bold" style={{ color: palette.text }}>
                          {t.subject}
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px]" style={{ color: palette.muted }}>
                          <span>{t.category_label}</span>
                          <ChevronRight className="size-3.5" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

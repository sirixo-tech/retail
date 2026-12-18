"use client";

import {
  AlertCircle,
  ArrowUpRight,
  Bot,
  Building2,
  CheckCircle2,
  Clock,
  LifeBuoy,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  User,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useToast } from "../../../components/pos-toast";

interface SupportCategory {
  key: string;
  label: string;
  description: string;
  sub_issues?: string[];
}

interface TicketMsg {
  id: string;
  sender_type: string;
  sender_name: string;
  body: string;
  is_internal_note: boolean;
  created_at: string;
}

interface SupportTicket {
  id: string;
  ticket_number: string;
  store_id?: string | null;
  store_name?: string | null;
  source: "customer" | "tenant";
  handler_level: "tenant" | "platform";
  category: string;
  category_label: string;
  sub_category?: string | null;
  affected_module?: string | null;
  subject: string;
  description: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "open" | "in_progress" | "waiting_customer" | "escalated" | "resolved" | "closed";
  requester_name: string;
  requester_email?: string | null;
  requester_phone?: string | null;
  order_number?: string | null;
  escalated_at?: string | null;
  escalation_reason?: string | null;
  resolution_summary?: string | null;
  messages: TicketMsg[];
  created_at: string;
  updated_at: string;
}

interface SummaryCounts {
  total: number;
  customer_open: number;
  escalated: number;
  platform_open: number;
  resolved: number;
}

const MODULES = [
  { key: "pos", label: "POS Billing & Display" },
  { key: "online_store", label: "Online Storefront" },
  { key: "inventory", label: "Inventory & Stock" },
  { key: "warehouse", label: "Warehouse & 3D Hub" },
  { key: "purchases", label: "Purchases & Suppliers" },
  { key: "hrm", label: "HRM & Staff Portal" },
  { key: "delivery", label: "Delivery & Rider" },
  { key: "payments", label: "Payment Gateways & UPI" },
  { key: "integrations", label: "Integrations & AI Try-On" },
  { key: "printing", label: "Printers & Hardware" },
  { key: "billing", label: "Subscription & Plan Billing" },
  { key: "other", label: "Other / General" },
];

function csrf() {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function statusMeta(status: string, handlerLevel: string): { label: string; cls: string } {
  if (status === "escalated" || (handlerLevel === "platform" && status === "open")) {
    return {
      label: status === "escalated" ? "Forwarded to Super Admin" : "With Super Admin",
      cls: "border-amber-200 bg-amber-50 text-amber-800",
    };
  }
  switch (status) {
    case "in_progress":
      return { label: "In Progress", cls: "border-sky-200 bg-sky-50 text-sky-700" };
    case "waiting_customer":
      return { label: "Waiting Customer", cls: "border-indigo-200 bg-indigo-50 text-indigo-700" };
    case "resolved":
    case "closed":
      return { label: status === "closed" ? "Closed" : "Resolved", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" };
    default:
      return { label: "Open", cls: "border-orange-200 bg-orange-50 text-orange-700" };
  }
}

function priorityPill(priority: string): string {
  switch (priority) {
    case "urgent":
      return "border-rose-300 bg-rose-50 text-rose-700";
    case "high":
      return "border-amber-300 bg-amber-50 text-amber-800";
    case "low":
      return "border-slate-200 bg-slate-50 text-slate-600";
    default:
      return "border-blue-200 bg-blue-50 text-blue-700";
  }
}

export default function TenantSupportPage() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [summary, setSummary] = useState<SummaryCounts>({
    total: 0,
    customer_open: 0,
    escalated: 0,
    platform_open: 0,
    resolved: 0,
  });
  const [tenantCategories, setTenantCategories] = useState<SupportCategory[]>([]);

  const [scope, setScope] = useState<"all" | "customer" | "platform" | "escalated">("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");

  // Reply box state
  const [replyBody, setReplyBody] = useState("");
  const [replyInternal, setReplyInternal] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);

  // Raise Ticket to Super Admin modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newCat, setNewCat] = useState("platform_bug");
  const [newSubCat, setNewSubCat] = useState("");
  const [newModule, setNewModule] = useState("pos");
  const [newPriority, setNewPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [newSubject, setNewSubject] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);

  // Forward / Escalate customer ticket modal
  const [escalateTarget, setEscalateTarget] = useState<SupportTicket | null>(null);
  const [escalateReason, setEscalateReason] = useState("");
  const [escalatePriority, setEscalatePriority] = useState<"medium" | "high" | "urgent">("high");
  const [escalating, setEscalating] = useState(false);
  const [aiBusyMode, setAiBusyMode] = useState<string | null>(null);
  const [aiAssist, setAiAssist] = useState<{
    suggestion: string;
    recommend_escalate?: boolean;
    provider?: string;
  } | null>(null);

  useEffect(() => {
    setAiAssist(null);
  }, [selectedId]);

  async function runTenantAiAssist(mode: "draft_reply" | "summarize" | "triage") {
    if (!selectedTicket) return;
    setAiBusyMode(mode);
    try {
      const res = await fetch("/api/v1/support/ai-assist", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ ticket_id: selectedTicket.id, mode }),
      });
      const body = (await res.json()) as {
        data?: { suggestion?: string; recommend_escalate?: boolean; provider?: string };
        error?: { message?: string };
      };
      if (res.ok && body.data?.suggestion) {
        setAiAssist({
          suggestion: body.data.suggestion,
          recommend_escalate: body.data.recommend_escalate,
          provider: body.data.provider,
        });
      }
    } finally {
      setAiBusyMode(null);
    }
  }

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (scope !== "all") qs.set("scope", scope);
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("q", search.trim());
      const res = await fetch(`/api/v1/support/tickets?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = await res.json();
        const rows = (body.data?.tickets ?? []) as SupportTicket[];
        setTickets(rows);
        if (body.data?.summary) setSummary(body.data.summary);
        if (Array.isArray(body.data?.categories?.tenant)) {
          setTenantCategories(body.data.categories.tenant);
        }
        setSelectedId((prev) => (prev && rows.some((r) => r.id === prev) ? prev : rows[0]?.id || ""));
      }
    } finally {
      setLoading(false);
    }
  }, [scope, statusFilter, search]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) ?? tickets[0] ?? null,
    [tickets, selectedId],
  );

  const activeCategoryMeta = useMemo(
    () => tenantCategories.find((c) => c.key === newCat) ?? tenantCategories[0],
    [tenantCategories, newCat],
  );

  async function handleCreatePlatformTicket(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubject.trim() || !newDesc.trim()) return;
    setCreating(true);
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          category: newCat,
          sub_category: newSubCat || undefined,
          affected_module: newModule,
          priority: newPriority,
          subject: newSubject.trim(),
          description: newDesc.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body?.error?.message || "Could not submit ticket to Super Admin.", "error");
        return;
      }
      setCreateOpen(false);
      setNewSubject("");
      setNewDesc("");
      setNewSubCat("");
      showToast(`Ticket ${body.data?.ticket_number || ""} sent to Super Admin Support.`);
      await loadTickets();
      if (body.data?.id) setSelectedId(body.data.id);
    } finally {
      setCreating(false);
    }
  }

  async function handleSendReply() {
    if (!selectedTicket || !replyBody.trim()) return;
    setSendingReply(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${selectedTicket.id}/reply`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          body: replyBody.trim(),
          is_internal_note: replyInternal,
        }),
      });
      if (!res.ok) {
        showToast("Could not post reply.", "error");
        return;
      }
      const body = await res.json();
      setReplyBody("");
      setReplyInternal(false);
      setTickets((prev) => prev.map((t) => (t.id === selectedTicket.id ? body.data : t)));
      showToast(replyInternal ? "Internal note added." : "Reply sent.");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleStatusUpdate(ticketId: string, nextStatus: string) {
    setSavingMeta(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${ticketId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        const body = await res.json();
        setTickets((prev) => prev.map((t) => (t.id === ticketId ? body.data : t)));
        showToast(`Ticket marked ${nextStatus}.`);
      }
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleEscalate(e: React.FormEvent) {
    e.preventDefault();
    if (!escalateTarget || !escalateReason.trim()) return;
    setEscalating(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${escalateTarget.id}/escalate`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          reason: escalateReason.trim(),
          priority: escalatePriority,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body?.error?.message || "Could not forward ticket.", "error");
        return;
      }
      setTickets((prev) => prev.map((t) => (t.id === escalateTarget.id ? body.data : t)));
      setEscalateTarget(null);
      setEscalateReason("");
      showToast("Customer ticket forwarded to Super Admin Platform Support.");
    } finally {
      setEscalating(false);
    }
  }

  return (
    <div className="space-y-6">

      {/* Page Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-[11.5px] font-medium text-muted">Analytics &amp; Setup / Helpdesk &amp; Escalations</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-ink">Support Center</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-700">
              <LifeBuoy size={11} />
              3-Tier Support Desk
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            Resolve online storefront customer tickets directly, forward complex issues to Super Admin, or raise platform/bug tickets with our engineering desk.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTickets()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
          >
            <Plus size={15} />
            Raise Ticket to Super Admin
          </button>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-xl border border-line bg-surface p-4 shadow-xs">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600">
            <User size={20} />
          </div>
          <div>
            <div className="num text-2xl font-semibold text-ink">{summary.customer_open}</div>
            <div className="text-[11.5px] font-semibold text-muted">Customer Tickets Open</div>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-xl border border-line bg-surface p-4 shadow-xs">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600">
            <ArrowUpRight size={20} />
          </div>
          <div>
            <div className="num text-2xl font-semibold text-ink">{summary.escalated}</div>
            <div className="text-[11.5px] font-semibold text-muted">Forwarded to Super Admin</div>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-xl border border-line bg-surface p-4 shadow-xs">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600">
            <Building2 size={20} />
          </div>
          <div>
            <div className="num text-2xl font-semibold text-ink">{summary.platform_open}</div>
            <div className="text-[11.5px] font-semibold text-muted">My Platform Tickets</div>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-xl border border-line bg-surface p-4 shadow-xs">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-600">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="num text-2xl font-semibold text-ink">{summary.resolved}</div>
            <div className="text-[11.5px] font-semibold text-muted">Resolved &amp; Closed</div>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="inline-flex flex-wrap rounded-xl border border-line bg-bg p-1">
          {(
            [
              ["all", "All Tickets"],
              ["customer", "Customer Inbox"],
              ["escalated", "Forwarded Customer"],
              ["platform", "My Platform Tickets"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setScope(key)}
              className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                scope === key ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="waiting_customer">Waiting Customer</option>
            <option value="escalated">Escalated</option>
            <option value="resolved">Resolved</option>
          </select>
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticket #, customer, subject..."
              className="h-9 w-56 rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
        </div>
      </div>

      {/* Master-Detail Support Queue & Conversation Inspector */}
      <div className="grid gap-4 lg:grid-cols-12 items-start">
        {/* Left Queue */}
        <div className="lg:col-span-5 space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
          {loading && tickets.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-muted">
              Loading support tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface p-10 text-center space-y-3">
              <MessageSquare size={26} className="mx-auto text-muted/60" />
              <p className="text-sm font-semibold text-ink">No support tickets found</p>
              <p className="text-xs text-muted">
                Customer enquiries from your online store and tickets you raise to Super Admin will appear here.
              </p>
            </div>
          ) : (
            tickets.map((t) => {
              const active = selectedTicket?.id === t.id;
              const st = statusMeta(t.status, t.handler_level);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  className={`w-full rounded-2xl border p-4 text-left transition cursor-pointer ${
                    active ? "border-accent bg-accent-soft/20 shadow-xs" : "border-line bg-surface hover:border-slate-300"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-bold text-ink">{t.ticket_number}</span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                          t.source === "customer"
                            ? "bg-purple-50 text-purple-700 border border-purple-200"
                            : "bg-indigo-50 text-indigo-700 border border-indigo-200"
                        }`}
                      >
                        {t.source === "customer" ? "Customer" : "Direct → Admin"}
                      </span>
                    </div>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <h3 className="mt-1.5 line-clamp-1 text-sm font-semibold text-ink">{t.subject}</h3>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                    <span>
                      {t.requester_name} · {t.category_label}
                    </span>
                    <span className={`rounded border px-1.5 py-0.2 text-[9.5px] font-bold uppercase ${priorityPill(t.priority)}`}>
                      {t.priority}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Conversation Workspace */}
        <div className="lg:col-span-7 rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
          {selectedTicket ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-ink">{selectedTicket.ticket_number}</span>
                    <span className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${statusMeta(selectedTicket.status, selectedTicket.handler_level).cls}`}>
                      {statusMeta(selectedTicket.status, selectedTicket.handler_level).label}
                    </span>
                    <span className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${priorityPill(selectedTicket.priority)}`}>
                      {selectedTicket.priority}
                    </span>
                  </div>
                  <h2 className="text-base font-bold text-ink">{selectedTicket.subject}</h2>
                  <p className="text-xs text-muted">
                    From <strong className="text-ink">{selectedTicket.requester_name}</strong>
                    {selectedTicket.requester_phone ? ` (${selectedTicket.requester_phone})` : ""} · {selectedTicket.category_label}
                    {selectedTicket.sub_category ? ` → ${selectedTicket.sub_category}` : ""}
                    {selectedTicket.order_number ? ` · Order ${selectedTicket.order_number}` : ""}
                    {selectedTicket.store_name ? ` · Store: ${selectedTicket.store_name}` : ""}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedTicket.source === "customer" && selectedTicket.handler_level !== "platform" && (
                    <button
                      type="button"
                      onClick={() => {
                        setEscalateTarget(selectedTicket);
                        setEscalateReason("");
                        setEscalatePriority(
                          selectedTicket.priority === "urgent" ? "urgent" : "high",
                        );
                      }}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                    >
                      <ArrowUpRight size={13} />
                      Forward to Super Admin
                    </button>
                  )}

                  <select
                    value={selectedTicket.status}
                    disabled={savingMeta}
                    onChange={(e) => void handleStatusUpdate(selectedTicket.id, e.target.value)}
                    className="h-8.5 rounded-xl border border-line bg-bg px-2.5 text-xs font-semibold text-ink outline-none"
                  >
                    <option value="open">Status: Open</option>
                    <option value="in_progress">Status: In Progress</option>
                    <option value="waiting_customer">Status: Waiting Customer</option>
                    <option value="resolved">Status: Resolved</option>
                    <option value="closed">Status: Closed</option>
                  </select>
                </div>
              </div>

              {selectedTicket.handler_level === "platform" && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900">
                  <ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    <div className="font-bold">Assigned to Super Admin Platform Support</div>
                    {selectedTicket.escalation_reason && (
                      <p className="mt-0.5 text-amber-800">Escalation reason: {selectedTicket.escalation_reason}</p>
                    )}
                  </div>
                </div>
              )}

              {/* Message Thread */}
              <div className="max-h-[340px] overflow-y-auto space-y-2.5 rounded-xl border border-line bg-bg/50 p-3.5">
                {selectedTicket.messages.map((m) => {
                  const isTenant = m.sender_type === "tenant";
                  const isPlatform = m.sender_type === "platform";
                  const isSystem = m.sender_type === "system";
                  return (
                    <div
                      key={m.id}
                      className={`rounded-xl p-3 text-xs ${
                        m.is_internal_note
                          ? "border border-amber-300 bg-amber-50 text-amber-950"
                          : isSystem
                            ? "border border-slate-200 bg-slate-100 text-slate-700"
                            : isPlatform
                              ? "border border-indigo-200 bg-indigo-50 text-indigo-950"
                              : isTenant
                                ? "ml-8 bg-slate-900 text-white"
                                : "mr-8 border border-line bg-surface text-ink"
                      }`}
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] opacity-80">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          {m.is_internal_note && <Lock size={10} />}
                          {m.sender_name}
                          {m.is_internal_note ? " (Internal Note — hidden from customer)" : ""}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock size={10} />
                          {m.created_at.slice(0, 16)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                    </div>
                  );
                })}
              </div>

              {/* AI Support Co-Pilot */}
              <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/45 p-3 space-y-2.5 dark:border-indigo-900/50 dark:bg-indigo-950/20">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                    <Bot size={14} className="text-indigo-600" />
                    <span>Support AI Co-Pilot</span>
                    {aiAssist?.provider ? (
                      <span className="rounded-full border border-indigo-200 bg-surface px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                        {aiAssist.provider}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { mode: "draft_reply", label: "Draft Reply" },
                        { mode: "summarize", label: "Summarize" },
                        { mode: "triage", label: "Triage" },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.mode}
                        type="button"
                        disabled={Boolean(aiBusyMode)}
                        onClick={() => void runTenantAiAssist(btn.mode)}
                        className="rounded-lg border border-indigo-200 bg-surface px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100/70 disabled:opacity-50 cursor-pointer"
                      >
                        {aiBusyMode === btn.mode ? "Thinking..." : btn.label}
                      </button>
                    ))}
                  </div>
                </div>
                {aiAssist?.suggestion ? (
                  <div className="rounded-lg border border-indigo-200 bg-surface p-3 text-xs text-ink space-y-2">
                    <p className="whitespace-pre-wrap leading-relaxed">{aiAssist.suggestion}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {aiAssist.recommend_escalate && selectedTicket.handler_level !== "platform" ? (
                        <button
                          type="button"
                          onClick={() => setEscalateTarget(selectedTicket)}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                        >
                          <ArrowUpRight size={12} />
                          Recommended: Forward to Super Admin
                        </button>
                      ) : (
                        <span />
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setAiAssist(null)}
                          className="rounded-md px-2 py-1 text-[11px] font-semibold text-muted hover:bg-surface-muted cursor-pointer"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyBody(aiAssist.suggestion)}
                          className="rounded-md bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                        >
                          Insert into Reply
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Reply Composer */}
              <div className="space-y-2.5">
                <textarea
                  rows={3}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={
                    replyInternal
                      ? "Write an internal note (visible to Store & Super Admin, hidden from customer)..."
                      : selectedTicket.source === "customer"
                        ? "Reply to customer or Super Admin..."
                        : "Reply to Super Admin engineering desk..."
                  }
                  className="w-full rounded-xl border border-line bg-bg p-3 text-xs text-ink outline-none focus:border-accent"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={replyInternal}
                      onChange={(e) => setReplyInternal(e.target.checked)}
                      className="size-4 rounded accent-amber-600"
                    />
                    <span>Save as Internal Note (hidden from shopper)</span>
                  </label>

                  <button
                    type="button"
                    disabled={sendingReply || !replyBody.trim()}
                    onClick={() => void handleSendReply()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    <Send size={13} />
                    <span>{sendingReply ? "Sending..." : replyInternal ? "Add Internal Note" : "Send Reply"}</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="py-16 text-center text-xs text-muted">
              Select a ticket from the queue on the left to inspect its full timeline and reply.
            </div>
          )}
        </div>
      </div>

      {/* MODAL 1: RAISE TICKET TO SUPER ADMIN */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h2 className="text-base font-semibold">Raise Support Ticket to Super Admin</h2>
                <p className="text-xs text-muted">
                  Report a software bug, billing query, payment gateway issue, domain/SSL request, or feature enquiry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreatePlatformTicket(e)} className="flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Issue Category *</label>
                  <select
                    value={newCat}
                    onChange={(e) => {
                      setNewCat(e.target.value);
                      setNewSubCat("");
                    }}
                    className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium outline-none focus:border-accent"
                  >
                    {(tenantCategories.length > 0
                      ? tenantCategories
                      : [{ key: "platform_bug", label: "Software Bug / UI Crash", description: "" }]
                    ).map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold">Affected Module</label>
                  <select
                    value={newModule}
                    onChange={(e) => setNewModule(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium outline-none focus:border-accent"
                  >
                    {MODULES.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {activeCategoryMeta?.sub_issues && activeCategoryMeta.sub_issues.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-muted">Quick Sub-Category:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeCategoryMeta.sub_issues.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => {
                          setNewSubCat(sub);
                          if (!newSubject.trim()) setNewSubject(sub);
                        }}
                        className={`rounded-full border px-3 py-1 text-[11px] font-medium cursor-pointer ${
                          newSubCat === sub
                            ? "border-accent bg-accent/10 text-accent"
                            : "border-line bg-bg text-ink"
                        }`}
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold">Subject *</label>
                  <input
                    required
                    value={newSubject}
                    onChange={(e) => setNewSubject(e.target.value)}
                    placeholder="Concise summary of issue or request"
                    className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Priority</label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as any)}
                    className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-semibold outline-none focus:border-accent"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent (Critical Blocker)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">Detailed Description *</label>
                <textarea
                  required
                  rows={4}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Describe steps to reproduce, order/invoice numbers, or exact requirement..."
                  className="w-full rounded-xl border border-line bg-bg p-3 text-xs outline-none focus:border-accent"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="h-9 rounded-xl border border-line px-4 text-xs font-semibold text-ink cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  <Send size={13} />
                  {creating ? "Submitting..." : "Submit to Super Admin"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: FORWARD / ESCALATE CUSTOMER TICKET TO SUPER ADMIN */}
      {escalateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-5 text-ink shadow-2xl space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200">
                  <ArrowUpRight size={18} />
                </span>
                <div>
                  <h3 className="text-sm font-bold">Forward {escalateTarget.ticket_number} to Super Admin</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Super Admin will see the full customer conversation and resolve platform/gateway/technical issues directly.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEscalateTarget(null)}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void handleEscalate(e)} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold">Reason for Forwarding *</label>
                <textarea
                  required
                  rows={3}
                  value={escalateReason}
                  onChange={(e) => setEscalateReason(e.target.value)}
                  placeholder="Explain what needs Super Admin attention (e.g. Payment debited on PhonePe webhook, need gateway trace)..."
                  className="w-full rounded-xl border border-line bg-bg p-3 text-xs outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">Escalation Priority</label>
                <select
                  value={escalatePriority}
                  onChange={(e) => setEscalatePriority(e.target.value as any)}
                  className="h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs font-semibold outline-none"
                >
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEscalateTarget(null)}
                  className="h-9 rounded-xl border border-line px-4 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={escalating}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  <AlertCircle size={13} />
                  {escalating ? "Forwarding..." : "Confirm Forward"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

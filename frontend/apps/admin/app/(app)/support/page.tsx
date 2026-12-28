"use client";

import { formatDateTimeIST } from "@selfx/types";
import { ErrorStateBanner, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Building2,
  CheckCircle2,
  Clock,
  LifeBuoy,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Store,
  User,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader, AdminStatTile } from "../admin-ui";

type TicketMessage = {
  id: string;
  sender_type: "customer" | "tenant" | "tenant_staff" | "platform" | "super_admin" | "system";
  sender_name: string;
  body: string;
  is_internal_note: boolean;
  created_at: string;
};

type SupportTicket = {
  id: string;
  ticket_number: string;
  tenant_id: string | null;
  tenant_name: string | null;
  tenant_slug: string | null;
  store_id: string | null;
  store_name: string | null;
  store_slug: string | null;
  source: "customer" | "tenant";
  handler_level: "tenant" | "platform";
  category: string;
  category_label: string;
  sub_category: string | null;
  affected_module: string | null;
  subject: string;
  description: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "open" | "in_progress" | "waiting_customer" | "escalated" | "resolved" | "closed";
  requester_name: string;
  requester_email: string | null;
  requester_phone: string | null;
  order_number: string | null;
  escalated_at: string | null;
  escalation_reason: string | null;
  resolved_at: string | null;
  resolution_summary: string | null;
  messages_count: number;
  last_message_preview: string;
  messages: TicketMessage[];
  created_at: string;
  updated_at: string;
};

type SummaryStats = {
  total: number;
  open_queue: number;
  escalated_customer: number;
  tenant_direct: number;
  urgent_open: number;
  resolved: number;
};

const PRIORITY_STYLE: Record<string, string> = {
  low: "bg-slate-100 text-slate-700",
  medium: "bg-sky-100 text-sky-800",
  high: "bg-amber-100 text-amber-800",
  urgent: "bg-rose-100 text-rose-800",
};

const STATUS_STYLE: Record<string, string> = {
  open: "bg-indigo-100 text-indigo-800",
  in_progress: "bg-blue-100 text-blue-800",
  waiting_customer: "bg-amber-100 text-amber-800",
  escalated: "bg-violet-100 text-violet-800",
  resolved: "bg-emerald-100 text-emerald-800",
  closed: "bg-slate-200 text-slate-700",
};

export default function SuperAdminSupportPage() {
  const [scope, setScope] = useState<"all" | "tenant" | "escalated">("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [summary, setSummary] = useState<SummaryStats>({
    total: 0,
    open_queue: 0,
    escalated_customer: 0,
    tenant_direct: 0,
    urgent_open: 0,
    resolved: 0,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTicket, setActiveTicket] = useState<SupportTicket | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const [replyBody, setReplyBody] = useState("");
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [replyStatus, setReplyStatus] = useState<string>("");
  const [sendingReply, setSendingReply] = useState(false);

  const [editStatus, setEditStatus] = useState("");
  const [editPriority, setEditPriority] = useState("");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);
  const [aiBusyMode, setAiBusyMode] = useState<string | null>(null);
  const [aiAssist, setAiAssist] = useState<{ suggestion: string; provider?: string } | null>(null);

  async function loadQueue(keepSelected = true) {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams();
      qs.set("scope", scope);
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (priorityFilter !== "all") qs.set("priority", priorityFilter);
      if (search.trim()) qs.set("q", search.trim());

      const res = await api<{
        data: { tickets: SupportTicket[]; summary: SummaryStats };
      }>(`/api/v1/platform/support/tickets?${qs.toString()}`);

      const list = res.data?.tickets ?? [];
      setTickets(list);
      if (res.data?.summary) setSummary(res.data.summary);

      const nextId =
        keepSelected && selectedId && list.some((t) => t.id === selectedId)
          ? selectedId
          : list[0]?.id ?? null;
      setSelectedId(nextId);
      if (nextId) {
        void loadDetail(nextId);
      } else {
        setActiveTicket(null);
      }
    } catch (err: unknown) {
      setLoadError(extractApiError(err, "Could not load Super Admin support queue."));
    } finally {
      setLoading(false);
    }
  }

  async function loadDetail(ticketId: string) {
    setLoadingDetail(true);
    setAiAssist(null);
    try {
      const res = await api<{ data: SupportTicket }>(`/api/v1/platform/support/tickets/${ticketId}`);
      setActiveTicket(res.data);
      setEditStatus(res.data.status);
      setEditPriority(res.data.priority);
      setResolutionSummary(res.data.resolution_summary ?? "");
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "Could not load ticket conversation.");
    } finally {
      setLoadingDetail(false);
    }
  }

  async function runPlatformAiAssist(mode: "draft_reply" | "summarize" | "root_cause") {
    if (!activeTicket) return;
    setAiBusyMode(mode);
    try {
      await warmCsrf();
      const res = await api<{ data: { suggestion: string; provider?: string } }>(
        "/api/v1/platform/support/ai-assist",
        {
          method: "POST",
          body: JSON.stringify({ ticket_id: activeTicket.id, mode }),
        },
      );
      setAiAssist(res.data);
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "AI Co-Pilot could not generate a suggestion.");
    } finally {
      setAiBusyMode(null);
    }
  }

  useEffect(() => {
    void loadQueue(true);
  }, [scope, statusFilter, priorityFilter]);

  function selectTicket(ticket: SupportTicket) {
    setSelectedId(ticket.id);
    setActiveTicket(ticket);
    setEditStatus(ticket.status);
    setEditPriority(ticket.priority);
    setResolutionSummary(ticket.resolution_summary ?? "");
    void loadDetail(ticket.id);
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!activeTicket || !replyBody.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      await warmCsrf();
      const res = await api<{ data: SupportTicket }>(
        `/api/v1/platform/support/tickets/${activeTicket.id}/reply`,
        {
          method: "POST",
          body: JSON.stringify({
            body: replyBody.trim(),
            is_internal_note: isInternalNote,
            ...(replyStatus ? { next_status: replyStatus } : {}),
          }),
        },
      );
      setActiveTicket(res.data);
      setEditStatus(res.data.status);
      setReplyBody("");
      setIsInternalNote(false);
      setReplyStatus("");
      notify.success("Reply posted to ticket thread.");
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "Failed to post reply.");
    } finally {
      setSendingReply(false);
    }
  }

  async function handleUpdateTicketMeta() {
    if (!activeTicket || savingMeta) return;
    setSavingMeta(true);
    try {
      await warmCsrf();
      const res = await api<{ data: SupportTicket }>(
        `/api/v1/platform/support/tickets/${activeTicket.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: editStatus,
            priority: editPriority,
            resolution_summary: resolutionSummary.trim() || null,
          }),
        },
      );
      setActiveTicket(res.data);
      notify.success("Ticket status & resolution updated.");
      await loadQueue(true);
    } catch (err: unknown) {
      const msg = (err as { error?: { message?: string } })?.error?.message;
      notify.error(msg ?? "Could not update ticket metadata.");
    } finally {
      setSavingMeta(false);
    }
  }

  const displayedTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) =>
      `${t.ticket_number} ${t.subject} ${t.tenant_name ?? ""} ${t.requester_name} ${t.category_label}`
        .toLowerCase()
        .includes(q),
    );
  }, [tickets, search]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        icon={LifeBuoy}
        iconClass="bg-[#ea580c] text-white"
        title="Platform Support Desk"
        subtitle="Resolve direct tenant technical requests and customer issues escalated from store consoles across all tenants."
        actions={
          <button
            type="button"
            onClick={() => void loadQueue(true)}
            disabled={loading}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh Queue
          </button>
        }
      />

      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <AdminStatTile
          icon={Clock}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Open Platform Queue"
          value={summary.open_queue}
          hint={`${summary.total} total handled`}
        />
        <AdminStatTile
          icon={Building2}
          iconClass="bg-blue-50 text-blue-600"
          label="Store Direct"
          value={summary.tenant_direct}
          hint="Raised from console"
        />
        <AdminStatTile
          icon={ShieldAlert}
          iconClass="bg-violet-50 text-violet-600"
          label="Escalated Customer"
          value={summary.escalated_customer}
          hint="Forwarded by tenants"
        />
        <AdminStatTile
          icon={AlertTriangle}
          iconClass="bg-rose-50 text-rose-600"
          label="High / Urgent Open"
          value={summary.urgent_open}
          hint="Priority SLA attention"
        />
        <AdminStatTile
          icon={CheckCircle2}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Resolved & Closed"
          value={summary.resolved}
          hint="Completed tickets"
        />
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "All Queue" },
              { id: "tenant", label: "Store Direct" },
              { id: "escalated", label: "Escalated Customer" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
              className={`rounded-xl px-3.5 py-2 text-[13px] font-semibold transition ${
                scope === item.id
                  ? "bg-slate-900 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search #, subject, tenant..."
              className="h-9 w-56 rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-[13px] focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 focus:outline-none"
          >
            <option value="all">All statuses</option>
            <option value="open">Open</option>
            <option value="escalated">Escalated</option>
            <option value="in_progress">In Progress</option>
            <option value="waiting_customer">Waiting Reply</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 focus:outline-none"
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
      </div>

      {loadError ? (
        <ErrorStateBanner
          title="Could not load support queue"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadQueue(true)}
          retrying={loading}
        />
      ) : null}

      {/* Split Inbox & Ticket Thread */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left List */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-2xs space-y-2 max-h-[760px] overflow-y-auto">
          {loading ? (
            <div className="py-12 text-center text-[13px] text-slate-500">Loading tickets...</div>
          ) : displayedTickets.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <LifeBuoy className="mx-auto size-8 text-slate-300" />
              <div className="text-[14px] font-semibold text-slate-700">Queue is clear</div>
              <p className="text-[12.5px] text-slate-500">
                No platform or escalated tickets match your current filters.
              </p>
            </div>
          ) : (
            displayedTickets.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTicket(t)}
                  className={`w-full rounded-xl border p-3.5 text-left transition space-y-2 ${
                    active
                      ? "border-[#ea580c]/50 bg-orange-50/40 shadow-2xs"
                      : "border-slate-200/70 hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11.5px] font-semibold text-slate-900">
                        {t.ticket_number}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          t.source === "customer"
                            ? "bg-violet-100 text-violet-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {t.source === "customer" ? "Escalated Customer" : "Store Direct"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                          PRIORITY_STYLE[t.priority] ?? "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {t.priority}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold capitalize ${
                          STATUS_STYLE[t.status] ?? "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {t.status.replace("_", " ")}
                      </span>
                    </div>
                  </div>

                  <div className="text-[13.5px] font-semibold text-slate-900 line-clamp-1">
                    {t.subject}
                  </div>
                  <p className="text-[12px] text-slate-500 line-clamp-2">{t.last_message_preview}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                      <Building2 className="size-3.5 text-slate-400" />
                      {t.tenant_name ?? "Store"}
                      {t.store_name ? ` · ${t.store_name}` : ""}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="size-3" />
                      {t.messages_count}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Detail & Thread */}
        <div className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs flex flex-col justify-between gap-5">
          {!activeTicket ? (
            <div className="py-24 text-center space-y-2">
              <MessageSquare className="mx-auto size-9 text-slate-300" />
              <div className="text-[14.5px] font-semibold text-slate-700">
                Select a ticket to inspect &amp; respond
              </div>
              <p className="text-[12.5px] text-slate-500">
                Choose a tenant direct ticket or escalated customer case from the queue on the left.
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-4">
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-slate-900 px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-white">
                        {activeTicket.ticket_number}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          activeTicket.source === "customer"
                            ? "bg-violet-100 text-violet-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {activeTicket.source === "customer" ? "Escalated Customer Ticket" : "Direct Store Ticket"}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {activeTicket.category_label}
                        {activeTicket.sub_category ? ` · ${activeTicket.sub_category}` : ""}
                      </span>
                      {activeTicket.affected_module ? (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-mono text-[11px] text-amber-800">
                          {activeTicket.affected_module}
                        </span>
                      ) : null}
                    </div>
                    <h2 className="text-[17px] font-semibold text-slate-900">
                      {activeTicket.subject}
                    </h2>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <User className="size-3.5" />
                        {activeTicket.requester_name}
                        {activeTicket.requester_email ? ` (${activeTicket.requester_email})` : ""}
                        {activeTicket.requester_phone ? ` · ${activeTicket.requester_phone}` : ""}
                      </span>
                      {activeTicket.order_number ? (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                          Order #{activeTicket.order_number}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {activeTicket.tenant_id ? (
                    <Link
                      href={`/tenants/${activeTicket.tenant_id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Store className="size-3.5" />
                      {activeTicket.tenant_name ?? "View Store"}
                      <ArrowUpRight className="size-3.5" />
                    </Link>
                  ) : null}
                </div>

                {/* Escalation Notice */}
                {activeTicket.escalation_reason ? (
                  <div className="rounded-xl border border-violet-200 bg-violet-50/70 p-3.5 text-[12.5px] text-violet-950">
                    <div className="font-semibold flex items-center gap-1.5">
                      <ShieldAlert className="size-4 text-violet-600" />
                      Escalated by Store Console
                    </div>
                    <p className="mt-1 text-violet-900/80">{activeTicket.escalation_reason}</p>
                  </div>
                ) : null}

                {/* Controls Card */}
                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-12">
                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Status
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] font-medium text-slate-800"
                    >
                      <option value="open">Open</option>
                      <option value="escalated">Escalated</option>
                      <option value="in_progress">In Progress</option>
                      <option value="waiting_customer">Waiting Reply</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3 space-y-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Priority
                    </label>
                    <select
                      value={editPriority}
                      onChange={(e) => setEditPriority(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] font-medium text-slate-800"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Resolution Summary
                    </label>
                    <input
                      type="text"
                      value={resolutionSummary}
                      onChange={(e) => setResolutionSummary(e.target.value)}
                      placeholder="Short fix/resolution note..."
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-[12.5px] text-slate-800"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-end">
                    <button
                      type="button"
                      disabled={savingMeta}
                      onClick={() => void handleUpdateTicketMeta()}
                      className="h-9 w-full rounded-lg bg-slate-900 px-3 text-[12px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingMeta ? "Saving..." : "Update"}
                    </button>
                  </div>
                </div>

                {/* Conversation */}
                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {loadingDetail ? (
                    <div className="py-6 text-center text-[12.5px] text-slate-500">
                      Loading messages...
                    </div>
                  ) : (
                    (activeTicket.messages ?? []).map((m) => {
                      const isAdmin = m.sender_type === "platform" || m.sender_type === "super_admin";
                      const isSystem = m.sender_type === "system";
                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl border p-3.5 text-[13px] ${
                            m.is_internal_note
                              ? "border-amber-200 bg-amber-50/75"
                              : isSystem
                                ? "border-slate-200 bg-slate-50 text-slate-600"
                                : isAdmin
                                  ? "border-indigo-200 bg-indigo-50/55"
                                  : "border-slate-200 bg-white"
                          }`}
                        >
                          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                            <div className="flex items-center gap-2 font-semibold text-slate-900">
                              <span>{m.sender_name}</span>
                              <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                                {m.sender_type.replace("_", " ")}
                              </span>
                              {m.is_internal_note ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                  <Lock className="size-2.5" />
                                  Internal Note (Hidden from Customer)
                                </span>
                              ) : null}
                            </div>
                            <span className="text-slate-400">
                              {formatDateTimeIST(m.created_at, { showTzSuffix: true })}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-slate-700 leading-relaxed">
                            {m.body}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Super Admin AI Co-Pilot */}
              <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/45 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-indigo-950">
                    <Bot className="size-3.5 text-indigo-600" />
                    <span>Platform Support AI Co-Pilot</span>
                    {aiAssist?.provider ? (
                      <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200">
                        {aiAssist.provider}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { mode: "draft_reply", label: "Draft Reply" },
                        { mode: "summarize", label: "Summarize" },
                        { mode: "root_cause", label: "Root Cause" },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.mode}
                        type="button"
                        disabled={Boolean(aiBusyMode)}
                        onClick={() => void runPlatformAiAssist(btn.mode)}
                        className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-[11.5px] font-semibold text-indigo-800 hover:bg-indigo-100/70 disabled:opacity-50 cursor-pointer"
                      >
                        {aiBusyMode === btn.mode ? "Thinking..." : btn.label}
                      </button>
                    ))}
                  </div>
                </div>
                {aiAssist?.suggestion ? (
                  <div className="rounded-lg border border-indigo-200 bg-white p-3 text-[12.5px] text-slate-800 space-y-2">
                    <p className="whitespace-pre-wrap leading-relaxed">{aiAssist.suggestion}</p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAiAssist(null)}
                        className="rounded-md px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer"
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
                ) : null}
              </div>

              {/* Reply Composer */}
              <form
                onSubmit={handleSendReply}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
              >
                <textarea
                  rows={3}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={
                    isInternalNote
                      ? "Write an internal note visible to the tenant operator & Super Admin only..."
                      : "Write a response to this ticket..."
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isInternalNote}
                        onChange={(e) => setIsInternalNote(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      Store-only internal note
                    </label>
                    <select
                      value={replyStatus}
                      onChange={(e) => setReplyStatus(e.target.value)}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] text-slate-700"
                    >
                      <option value="">Keep status</option>
                      <option value="in_progress">Mark In Progress</option>
                      <option value="waiting_customer">Mark Waiting Reply</option>
                      <option value="resolved">Mark Resolved</option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={sendingReply || !replyBody.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#c2410c] disabled:opacity-45"
                  >
                    <Send className="size-3.5" />
                    {sendingReply ? "Sending..." : isInternalNote ? "Add Internal Note" : "Send Reply"}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

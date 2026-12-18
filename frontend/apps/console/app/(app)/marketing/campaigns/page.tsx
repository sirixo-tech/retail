"use client";

import {
  Button,
  DateTimePicker,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  notify,
} from "@selfx/ui";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  ListChecks,
  Mail,
  Megaphone,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Tag,
  Trash2,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildSafeEmailPreviewDoc,
  formatCouponDiscount,
  formatDateTime,
  formatInrFromPaise,
  interpolatePreviewText,
  mapCampaignStatusBadge,
  MARKETING_VARIABLES,
  MarketingApiError,
  marketingFetch,
  stripHtmlToPlainText,
  toLocalDateTimeInput,
  type Campaign,
  type CampaignDispatchResult,
  type MarketingChannel,
  type MarketingSegment,
  type MarketingTemplate,
  type StoreCoupon,
  type TestSendResult,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { CampaignRecipientsDrawer, ConfirmDialog } from "../recipients-drawer";

type DispatchMode = "now" | "schedule" | "draft";

function CampaignsWorkspace() {
  const searchParams = useSearchParams();
  const handledUrlParamsRef = useRef(false);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [segments, setSegments] = useState<MarketingSegment[]>([]);
  const [templates, setTemplates] = useState<MarketingTemplate[]>([]);
  const [coupons, setCoupons] = useState<StoreCoupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  // Filters
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Composer Modal (Create & Edit)
  const [showModal, setShowModal] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [saving, setSaving] = useState(false);

  // Composer Form State
  const [formName, setFormName] = useState("");
  const [formChannel, setFormChannel] = useState<MarketingChannel>("whatsapp");
  const [formSegment, setFormSegment] = useState("");
  const [formTemplateId, setFormTemplateId] = useState("");
  const [formDltTemplateId, setFormDltTemplateId] = useState("");
  const [formCouponId, setFormCouponId] = useState("");
  const [formSubject, setFormSubject] = useState("");
  const [formBody, setFormBody] = useState("");
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>("now");
  const [formScheduleTime, setFormScheduleTime] = useState("");

  // Test Sending
  const [testRecipient, setTestRecipient] = useState("");
  const [testSending, setTestSending] = useState(false);
  const [lastPreviewText, setLastPreviewText] = useState<string | null>(null);

  // Row Actions
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [drawerCampaign, setDrawerCampaign] = useState<{ id: string; name: string } | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const [cRes, sRes, tRes, cpRes] = await Promise.all([
        marketingFetch<Campaign[]>("/api/v1/marketing/campaigns"),
        marketingFetch<MarketingSegment[]>("/api/v1/marketing/segments"),
        marketingFetch<MarketingTemplate[]>("/api/v1/marketing/templates"),
        marketingFetch<StoreCoupon[]>("/api/v1/coupons").catch(() => ({ data: [] as StoreCoupon[] })),
      ]);

      setCampaigns(Array.isArray(cRes.data) ? cRes.data : []);
      const segList = Array.isArray(sRes.data) ? sRes.data : [];
      setSegments(segList);
      setTemplates(Array.isArray(tRes.data) ? tRes.data : []);
      const couponList = Array.isArray(cpRes.data) ? cpRes.data : [];
      setCoupons(couponList);

      setFormSegment((prev) => prev || segList[0]?.name || "");
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Unable to load campaigns and audience segments.",
        code: err instanceof MarketingApiError ? err.code : undefined,
        requestId: err instanceof MarketingApiError ? err.requestId : undefined,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Honor ?new=true and ?segment=<name> when navigating from Segments or Overview
  useEffect(() => {
    if (handledUrlParamsRef.current || loading) return;
    const paramNew = searchParams.get("new");
    const paramSegment = searchParams.get("segment");

    if (paramSegment) {
      const matched = segments.find(
        (s) => s.name.toLowerCase() === paramSegment.toLowerCase(),
      );
      setFormSegment(matched ? matched.name : paramSegment);
      setEditingCampaign(null);
      setShowModal(true);
      handledUrlParamsRef.current = true;
    } else if (paramNew === "true") {
      setEditingCampaign(null);
      setShowModal(true);
      handledUrlParamsRef.current = true;
    }
  }, [loading, searchParams, segments]);

  const selectableCoupons = useMemo(
    () => coupons.filter((c) => c.status === "active" || c.id === formCouponId),
    [coupons, formCouponId],
  );

  const selectedCoupon = useMemo(
    () => coupons.find((c) => c.id === formCouponId) ?? null,
    [coupons, formCouponId],
  );

  const channelTemplates = useMemo(
    () => templates.filter((t) => t.channel === formChannel),
    [templates, formChannel],
  );

  const activeSegmentObj = useMemo(
    () => segments.find((s) => s.name === formSegment),
    [segments, formSegment],
  );

  function resetComposer(preferredSegment?: string) {
    setEditingCampaign(null);
    setFormName("");
    setFormChannel("whatsapp");
    setFormSegment(preferredSegment || segments[0]?.name || "");
    setFormTemplateId("");
    setFormDltTemplateId("");
    setFormCouponId("");
    setFormSubject("");
    setFormBody("");
    setDispatchMode("now");
    setFormScheduleTime("");
    setTestRecipient("");
    setLastPreviewText(null);
  }

  function openCreateModal() {
    resetComposer();
    setShowModal(true);
  }

  function openEditModal(camp: Campaign) {
    setEditingCampaign(camp);
    setFormName(camp.name);
    setFormChannel(camp.channel);
    setFormSegment(camp.target_segment);
    setFormTemplateId(camp.template_id || "");
    setFormDltTemplateId(camp.dlt_template_id || "");
    setFormCouponId(camp.coupon_id || "");
    setFormSubject(camp.subject || "");
    setFormBody(camp.message_body);
    setDispatchMode(camp.scheduled_at ? "schedule" : "draft");
    setFormScheduleTime(toLocalDateTimeInput(camp.scheduled_at));
    setTestRecipient("");
    setLastPreviewText(null);
    setShowModal(true);
  }

  function handleSelectTemplate(tplId: string) {
    setFormTemplateId(tplId);
    if (!tplId) return;
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setFormBody(tpl.content);
    if (tpl.subject) setFormSubject(tpl.subject);
    if (tpl.channel === "sms" && tpl.meta_payload?.dlt_template_id) {
      setFormDltTemplateId(String(tpl.meta_payload.dlt_template_id));
    }
    notify.info(`Applied template "${tpl.name}".`);
  }

  function insertVariable(tag: string) {
    setFormBody((prev) => {
      if (!prev) return tag;
      return prev.endsWith(" ") || prev.endsWith("\n") ? `${prev}${tag}` : `${prev} ${tag}`;
    });
  }

  async function handleSubmitCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!formName.trim()) {
      notify.error("Please enter a campaign name.");
      return;
    }
    if (!formSegment.trim()) {
      notify.error("Please select a target audience segment.");
      return;
    }
    if (formChannel === "email" && !formSubject.trim()) {
      notify.error("Email subject line is required.");
      return;
    }
    if (!formBody.trim()) {
      notify.error("Please enter message content.");
      return;
    }
    if (dispatchMode === "schedule" && !formScheduleTime) {
      notify.error("Please choose a scheduled date & time.");
      return;
    }

    setSaving(true);
    try {
      const couponCode =
        selectedCoupon?.code ||
        (editingCampaign && formCouponId === editingCampaign.coupon_id
          ? editingCampaign.coupon_code || null
          : null);

      if (editingCampaign) {
        await marketingFetch<Campaign>(`/api/v1/marketing/campaigns/${editingCampaign.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: formName.trim(),
            channel: formChannel,
            target_segment: formSegment,
            subject: formChannel === "email" ? formSubject.trim() : null,
            message_body: formBody,
            template_id: formTemplateId || null,
            coupon_id: formCouponId || null,
            coupon_code: couponCode,
            dlt_template_id:
              formChannel === "sms" && formDltTemplateId.trim()
                ? formDltTemplateId.trim()
                : null,
            scheduled_at:
              dispatchMode === "schedule" && formScheduleTime ? formScheduleTime : null,
          }),
        });
        notify.success(`Campaign "${formName.trim()}" updated.`);
      } else {
        const res = await marketingFetch<Campaign>("/api/v1/marketing/campaigns", {
          method: "POST",
          body: JSON.stringify({
            name: formName.trim(),
            channel: formChannel,
            target_segment: formSegment,
            subject: formChannel === "email" ? formSubject.trim() : null,
            message_body: formBody,
            template_id: formTemplateId || null,
            coupon_id: formCouponId || null,
            coupon_code: couponCode,
            dlt_template_id:
              formChannel === "sms" && formDltTemplateId.trim()
                ? formDltTemplateId.trim()
                : null,
            send_now: dispatchMode === "now",
            scheduled_at:
              dispatchMode === "schedule" && formScheduleTime ? formScheduleTime : null,
          }),
        });

        const created = res.data;
        if (dispatchMode === "now") {
          const summary = created.dispatch_summary;
          if (summary?.queued) {
            notify.success(
              `Campaign queued for ${summary.target_count ?? created.target_count} shoppers.`,
            );
          } else if ((created.sent_count ?? 0) > 0) {
            if ((created.failed_count ?? 0) > 0) {
              notify.warning(
                `Dispatched to ${created.sent_count} shoppers (${created.failed_count} failed).`,
              );
            } else {
              notify.success(`Campaign dispatched to ${created.sent_count} shoppers!`);
            }
          } else {
            notify.warning(
              "Campaign saved, but 0 messages were delivered. Check delivery logs or channel configuration.",
            );
          }
        } else if (dispatchMode === "schedule") {
          notify.success(`Campaign scheduled for ${formatDateTime(formScheduleTime)}.`);
        } else {
          notify.success(`Campaign "${created.name}" saved as draft.`);
        }
      }

      setShowModal(false);
      resetComposer();
      void loadData(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to save campaign.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDispatch(camp: Campaign) {
    setDispatchingId(camp.id);
    try {
      const res = await marketingFetch<CampaignDispatchResult>(
        `/api/v1/marketing/campaigns/${camp.id}/dispatch`,
        { method: "POST" },
      );
      if (res.data.failed_count > 0) {
        notify.warning(
          `"${camp.name}" partially sent: ${res.data.sent_count} delivered, ${res.data.failed_count} failed.`,
        );
      } else {
        notify.success(`"${camp.name}" sent to ${res.data.sent_count} shoppers.`);
      }
      void loadData(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError
          ? err.message
          : "Campaign was not sent. Verify channel integration.",
      );
    } finally {
      setDispatchingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await marketingFetch<{ deleted: boolean }>(
        `/api/v1/marketing/campaigns/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      notify.success(`Campaign "${deleteTarget.name}" deleted.`);
      setDeleteTarget(null);
      void loadData(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Could not delete campaign.",
      );
    } finally {
      setDeleting(false);
    }
  }

  async function handleTestSend() {
    if (!testRecipient.trim() || !formBody.trim()) {
      notify.warning("Enter both a test recipient and message content before testing.");
      return;
    }
    setTestSending(true);
    try {
      const res = await marketingFetch<TestSendResult>(
        "/api/v1/marketing/campaigns/test-send",
        {
          method: "POST",
          body: JSON.stringify({
            channel: formChannel,
            recipient: testRecipient.trim(),
            message_body: formBody,
            subject: formChannel === "email" ? formSubject : undefined,
            coupon_code: selectedCoupon?.code || undefined,
            dlt_template_id:
              formChannel === "sms" && formDltTemplateId.trim()
                ? formDltTemplateId.trim()
                : undefined,
          }),
        },
      );

      if (res.data.preview_text) {
        setLastPreviewText(res.data.preview_text);
      }

      if (res.data.sent === true) {
        notify.success(res.data.message || `Test ${formChannel} sent to ${testRecipient.trim()}.`);
      } else {
        notify.error(
          res.data.message ||
            `Test ${formChannel} could not be sent. Verify your ${formChannel.toUpperCase()} integration.`,
        );
      }
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Test send failed.",
      );
    } finally {
      setTestSending(false);
    }
  }

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (channelFilter !== "all" && c.channel !== channelFilter) return false;
      if (statusFilter !== "all") {
        if (statusFilter === "sent" && c.status !== "sent" && c.status !== "partial") return false;
        if (statusFilter !== "sent" && c.status !== statusFilter) return false;
      }
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.target_segment.toLowerCase().includes(q) &&
        !(c.coupon_code || "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [campaigns, channelFilter, statusFilter, search]);

  const previewInterpolatedBody = useMemo(
    () =>
      lastPreviewText ||
      interpolatePreviewText(formBody, {
        couponCode: selectedCoupon?.code || "WELCOME10",
      }),
    [formBody, lastPreviewText, selectedCoupon],
  );

  const previewEmailDoc = useMemo(
    () => buildSafeEmailPreviewDoc(previewInterpolatedBody),
    [previewInterpolatedBody],
  );

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Marketing Campaigns"
        subtitle="Create, schedule, edit, test-send, and track multi-channel store campaigns with coupon attribution."
        actionButton={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadData(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Button variant="primary" size="md" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create Campaign</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load campaigns"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs md:flex-row md:items-center md:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <input
              type="text"
              placeholder="Search campaign, segment, or coupon..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-4 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>

          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
            {(["all", "whatsapp", "sms", "email"] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                  channelFilter === ch
                    ? "bg-accent-btn text-accent-ink shadow-2xs"
                    : "text-muted hover:bg-surface-muted hover:text-ink"
                }`}
              >
                {ch === "all" ? "All" : ch}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-faint" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 cursor-pointer rounded-xl border border-line bg-surface pl-3 pr-8 text-xs font-semibold text-ink focus:border-accent focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="sent">Sent / Partial</option>
            <option value="scheduled">Scheduled</option>
            <option value="draft">Draft</option>
            <option value="failed">Failed</option>
          </select>
        </div>
      </div>

      {/* Campaigns Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-64 animate-pulse rounded-2xl border border-line bg-surface"
            />
          ))}
        </div>
      ) : filteredCampaigns.length > 0 ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredCampaigns.map((c) => {
            const isWa = c.channel === "whatsapp";
            const isSms = c.channel === "sms";
            const statusDef = mapCampaignStatusBadge(c.status);
            const canEdit = c.status !== "sent" && c.status !== "partial";
            const isDispatched = c.status === "sent" || c.status === "partial";
            const isBusy = dispatchingId === c.id;

            return (
              <div
                key={c.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`shrink-0 rounded-xl p-2.5 ${
                          isWa
                            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400"
                            : isSms
                              ? "bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400"
                              : "bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400"
                        }`}
                      >
                        {isWa ? (
                          <Smartphone className="h-5 w-5" />
                        ) : isSms ? (
                          <MessageSquare className="h-5 w-5" />
                        ) : (
                          <Mail className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                          {c.channel}
                        </span>
                        <h3 className="truncate font-bold text-ink">{c.name}</h3>
                      </div>
                    </div>

                    <StatusBadge status={statusDef.status} label={statusDef.label} />
                  </div>

                  {/* Segment + Coupon metadata */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 font-medium text-ink">
                      <Users className="h-3.5 w-3.5 text-faint" />
                      {c.target_segment}
                    </span>
                    {c.coupon_code ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-accent/25 bg-accent-soft px-2 py-1 font-mono text-[11px] font-semibold text-accent">
                        <Tag className="h-3 w-3" />
                        {c.coupon_code}
                      </span>
                    ) : null}
                  </div>

                  {/* Snippet */}
                  <div className="mt-3 rounded-xl border border-line bg-bg p-3 text-xs text-muted">
                    {c.subject ? (
                      <p className="mb-1 truncate font-semibold text-ink">{c.subject}</p>
                    ) : null}
                    <p className="line-clamp-2 leading-relaxed">
                      {c.channel === "email"
                        ? stripHtmlToPlainText(c.message_body)
                        : c.message_body}
                    </p>
                  </div>

                  {/* Metrics if dispatched */}
                  {isDispatched || c.sent_count > 0 || c.failed_count > 0 ? (
                    <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-xl border border-line bg-bg p-2.5 text-center text-xs">
                      <div>
                        <span className="block text-[10px] font-semibold uppercase text-faint">
                          Delivered
                        </span>
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {c.sent_count}
                        </span>
                        {c.failed_count > 0 ? (
                          <span className="ml-1 text-[10px] text-rose-600 dark:text-rose-400">
                            ({c.failed_count} fail)
                          </span>
                        ) : null}
                      </div>
                      <div>
                        <span className="block text-[10px] font-semibold uppercase text-faint">
                          Clicks
                        </span>
                        <span className="font-bold text-accent">
                          {c.metrics?.clicks ?? 0}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-semibold uppercase text-faint">
                          Sales
                        </span>
                        <span className="font-bold text-ink">
                          {formatInrFromPaise(c.metrics?.estimated_revenue_paise ?? 0)}
                        </span>
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Bottom Actions */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5 text-xs">
                  <span className="font-medium text-muted">
                    {c.sent_at
                      ? `Sent ${formatDateTime(c.sent_at)}`
                      : c.scheduled_at
                        ? `Scheduled ${formatDateTime(c.scheduled_at)}`
                        : `${c.target_count} est. contacts`}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDrawerCampaign({ id: c.id, name: c.name })}
                      title="Recipient Delivery Logs"
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      <ListChecks className="h-3.5 w-3.5" />
                      <span>Logs</span>
                    </button>

                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        title="Edit campaign"
                        className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      title="Delete campaign"
                      className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>

                    {canEdit ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void handleDispatch(c)}
                        disabled={isBusy}
                      >
                        {isBusy ? (
                          <RefreshCw className="h-3 w-3 animate-spin" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                        <span>Send</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <Megaphone className="mx-auto h-10 w-10 text-faint" />
          <h3 className="mt-3 text-sm font-bold text-ink">No campaigns found</h3>
          <p className="mt-1 text-xs text-muted">
            {search || channelFilter !== "all" || statusFilter !== "all"
              ? "Try adjusting your search or channel filters."
              : "Create your first WhatsApp, SMS, or Email broadcast to engage retail shoppers."}
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create Campaign</span>
            </Button>
          </div>
        </div>
      )}

      {/* Campaign Composer Modal (Create / Edit) */}
      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-xs">
          <div className="my-6 w-full max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line bg-bg px-6 py-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {editingCampaign ? "Edit Marketing Campaign" : "Create Marketing Campaign"}
                </h2>
                <p className="text-xs text-muted">
                  Configure channel, audience segment, coupon offer, message copy, and delivery timing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="cursor-pointer rounded-xl p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid max-h-[82vh] grid-cols-1 overflow-y-auto lg:grid-cols-12">
              {/* Left Form */}
              <form
                onSubmit={handleSubmitCampaign}
                className="space-y-5 border-b border-line p-6 lg:col-span-7 lg:border-b-0 lg:border-r"
              >
                {/* Campaign Name */}
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Campaign Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Weekend Mega Sale 20% OFF"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>

                {/* Delivery Channel */}
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">
                    Delivery Channel <span className="text-rose-500">*</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        {
                          id: "whatsapp",
                          label: "WhatsApp",
                          icon: Smartphone,
                          iconColor: "text-emerald-600 dark:text-emerald-400",
                        },
                        {
                          id: "sms",
                          label: "SMS (DLT)",
                          icon: MessageSquare,
                          iconColor: "text-amber-600 dark:text-amber-400",
                        },
                        {
                          id: "email",
                          label: "Email",
                          icon: Mail,
                          iconColor: "text-violet-600 dark:text-violet-400",
                        },
                      ] as const
                    ).map((ch) => {
                      const Icon = ch.icon;
                      const active = formChannel === ch.id;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            setFormChannel(ch.id);
                            setFormTemplateId("");
                            setLastPreviewText(null);
                          }}
                          className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border p-3 text-xs font-semibold transition ${
                            active
                              ? "border-accent bg-accent-soft text-accent shadow-2xs ring-1 ring-accent"
                              : "border-line bg-bg text-muted hover:bg-surface-muted hover:text-ink"
                          }`}
                        >
                          <Icon className={`h-4 w-4 ${ch.iconColor}`} />
                          <span>{ch.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Target Segment */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                      Target Audience Segment <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-xs font-bold text-accent">
                      {activeSegmentObj?.estimated_count.toLocaleString("en-IN") ?? 0} shoppers est.
                    </span>
                  </div>
                  <select
                    value={formSegment}
                    onChange={(e) => setFormSegment(e.target.value)}
                    className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3.5 text-sm text-ink focus:border-accent focus:outline-none"
                  >
                    {segments.map((seg) => (
                      <option key={seg.id} value={seg.name}>
                        {seg.name} ({seg.estimated_count} contacts)
                      </option>
                    ))}
                  </select>
                  {activeSegmentObj?.description ? (
                    <p className="mt-1 text-[11.5px] text-muted">{activeSegmentObj.description}</p>
                  ) : null}
                </div>

                {/* Preset Template + Attach Coupon */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted">
                      Preset Template
                    </label>
                    <select
                      value={formTemplateId}
                      onChange={(e) => handleSelectTemplate(e.target.value)}
                      className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">— Write custom message —</option>
                      {channelTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                      Attach Store Coupon
                      <InfoTooltip
                        title="Coupon Attribution"
                        content="Orders redeemed with this coupon code are automatically attributed to this campaign in Analytics."
                      />
                    </label>
                    <select
                      value={formCouponId}
                      onChange={(e) => {
                        setFormCouponId(e.target.value);
                        setLastPreviewText(null);
                      }}
                      className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">— No coupon attached —</option>
                      {selectableCoupons.map((cp) => (
                        <option key={cp.id} value={cp.id}>
                          {cp.code} · {formatCouponDiscount(cp)}
                          {cp.status !== "active" ? ` (${cp.status})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedCoupon ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2">
                      <Tag className="h-4 w-4 text-accent" />
                      <span className="font-semibold text-ink">
                        Attached: <span className="font-mono text-accent">{selectedCoupon.code}</span>{" "}
                        ({formatCouponDiscount(selectedCoupon)})
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => insertVariable("{{coupon_code}}")}
                    >
                      + Insert {"{{coupon_code}}"}
                    </Button>
                  </div>
                ) : null}

                {/* SMS DLT Template ID */}
                {formChannel === "sms" ? (
                  <div>
                    <label className="mb-1.5 flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                      TRAI DLT Template ID
                      <InfoTooltip
                        title="India TRAI DLT"
                        content="Auto-filled when choosing a DLT-registered SMS template. Required by Indian SMS gateways for commercial broadcasts."
                      />
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 17071618294029182"
                      value={formDltTemplateId}
                      onChange={(e) => setFormDltTemplateId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                    />
                  </div>
                ) : null}

                {/* Email Subject */}
                {formChannel === "email" ? (
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                      Email Subject Line <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Exclusive Weekend Offer at {{store_name}}"
                      value={formSubject}
                      onChange={(e) => setFormSubject(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                    />
                  </div>
                ) : null}

                {/* Message Body */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                      Message Content <span className="text-rose-500">*</span>
                    </label>
                    <span className="font-mono text-[11px] text-faint">
                      {formBody.length} chars
                      {formChannel === "sms"
                        ? ` · ${Math.max(1, Math.ceil(formBody.length / 160))} SMS`
                        : ""}
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    required
                    placeholder="Write your personalized retail offer here..."
                    value={formBody}
                    onChange={(e) => {
                      setFormBody(e.target.value);
                      setLastPreviewText(null);
                    }}
                    className="w-full rounded-xl border border-line bg-bg p-3 font-mono text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-faint">Variables:</span>
                    {MARKETING_VARIABLES.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => insertVariable(tag)}
                        className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Delivery Timing */}
                <div className="space-y-3 rounded-xl border border-line bg-bg p-4">
                  <span className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Delivery Timing
                  </span>
                  <div className="flex flex-wrap items-center gap-4">
                    {!editingCampaign ? (
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                        <input
                          type="radio"
                          name="dispatch_mode"
                          checked={dispatchMode === "now"}
                          onChange={() => setDispatchMode("now")}
                          className="accent-accent"
                        />
                        <span>Dispatch Now</span>
                      </label>
                    ) : null}

                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                      <input
                        type="radio"
                        name="dispatch_mode"
                        checked={dispatchMode === "schedule"}
                        onChange={() => setDispatchMode("schedule")}
                        className="accent-accent"
                      />
                      <span>Schedule for Later</span>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                      <input
                        type="radio"
                        name="dispatch_mode"
                        checked={dispatchMode === "draft"}
                        onChange={() => setDispatchMode("draft")}
                        className="accent-accent"
                      />
                      <span>Save as Draft</span>
                    </label>
                  </div>

                  {dispatchMode === "schedule" ? (
                    <div className="border-t border-line pt-3">
                      <label className="mb-1.5 block text-xs font-medium text-muted">
                        Broadcast Date &amp; Time
                      </label>
                      <DateTimePicker
                        value={formScheduleTime}
                        onChange={setFormScheduleTime}
                        placeholder="Choose broadcast date & time"
                      />
                    </div>
                  ) : null}
                </div>

                {/* Footer Actions */}
                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => setShowModal(false)}
                    disabled={saving}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="md" disabled={saving}>
                    {saving ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : editingCampaign ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : dispatchMode === "now" ? (
                      <Send className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                    <span>
                      {editingCampaign
                        ? "Save Changes"
                        : dispatchMode === "now"
                          ? "Dispatch Campaign"
                          : dispatchMode === "schedule"
                            ? "Schedule Campaign"
                            : "Save Draft"}
                    </span>
                  </Button>
                </div>
              </form>

              {/* Right Preview & Test-Send Panel */}
              <div className="flex flex-col justify-between space-y-6 bg-bg p-6 lg:col-span-5">
                <div>
                  <div className="flex items-center justify-between border-b border-line pb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted">
                      Live Shopper Preview
                    </span>
                    <span className="text-[11px] font-semibold capitalize text-accent">
                      {formChannel} Preview
                    </span>
                  </div>

                  {/* WhatsApp Preview */}
                  {formChannel === "whatsapp" ? (
                    <div className="mx-auto mt-4 max-w-[300px] rounded-3xl border-4 border-line bg-surface-muted p-3 shadow-md">
                      <div className="mb-2 flex items-center justify-between border-b border-line pb-1.5 text-[10.5px] text-muted">
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          Official Store WhatsApp
                        </span>
                        <span>Now</span>
                      </div>
                      <div className="space-y-2 rounded-2xl border border-line bg-surface p-3.5 text-xs text-ink shadow-2xs">
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {previewInterpolatedBody ||
                            "Write your WhatsApp broadcast copy on the left to preview it here."}
                        </p>
                        <div className="flex items-center justify-between border-t border-line pt-2 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          <span>Shop Online Store</span>
                          <ExternalLink className="h-3 w-3" />
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* SMS Preview */}
                  {formChannel === "sms" ? (
                    <div className="mx-auto mt-4 max-w-[300px] rounded-3xl border-4 border-line bg-surface-muted p-3 shadow-md">
                      <div className="mb-2 text-center font-mono text-[10px] font-bold text-muted">
                        SMS · TRAI DLT
                      </div>
                      <div className="rounded-2xl bg-accent-btn p-3.5 text-xs text-accent-ink shadow-2xs">
                        <p className="whitespace-pre-wrap leading-relaxed">
                          {previewInterpolatedBody ||
                            "Enter SMS message text on the left to see preview."}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {/* Email Preview (Sandboxed iframe) */}
                  {formChannel === "email" ? (
                    <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                      <div className="border-b border-line bg-surface-muted/60 px-3.5 py-2.5 text-xs">
                        <span className="text-[10.5px] font-semibold uppercase text-faint">
                          Subject:
                        </span>
                        <p className="font-bold text-ink">
                          {interpolatePreviewText(formSubject, {
                            couponCode: selectedCoupon?.code || "WELCOME10",
                          }) || "Enter email subject line..."}
                        </p>
                      </div>
                      <iframe
                        title="Campaign email preview"
                        sandbox=""
                        srcDoc={previewEmailDoc}
                        className="h-60 w-full border-0 bg-white"
                      />
                    </div>
                  ) : null}
                </div>

                {/* Test Send Card */}
                <div className="space-y-2.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <Zap className="h-3.5 w-3.5 text-amber-500" />
                    <span>Send a Live Test</span>
                  </div>
                  <p className="text-[11.5px] text-muted">
                    Send one sample message to your own phone or email before broadcasting to customers.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder={
                        formChannel === "email" ? "you@yourstore.com" : "+91 98765 43210"
                      }
                      value={testRecipient}
                      onChange={(e) => setTestRecipient(e.target.value)}
                      className="h-9 flex-1 rounded-xl border border-line bg-bg px-3 text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleTestSend()}
                      disabled={testSending}
                    >
                      {testSending ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>{testSending ? "Sending…" : "Test"}</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Recipient Delivery Logs Slide-Over */}
      <CampaignRecipientsDrawer
        campaignId={drawerCampaign?.id ?? null}
        campaignName={drawerCampaign?.name}
        onClose={() => setDrawerCampaign(null)}
      />

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Campaign?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.name}" and its recipient delivery logs? This cannot be undone.`
            : ""
        }
        confirmLabel="Delete Campaign"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

export default function MarketingCampaignsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-6 pb-12">
          <MarketingNav
            title="Marketing Campaigns"
            subtitle="Loading campaigns workspace..."
          />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-56 animate-pulse rounded-2xl border border-line bg-surface"
              />
            ))}
          </div>
        </div>
      }
    >
      <CampaignsWorkspace />
    </Suspense>
  );
}

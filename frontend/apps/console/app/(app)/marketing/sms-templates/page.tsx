"use client";

import {
  Button,
  ErrorStateBanner,
  InfoTooltip,
  StatusBadge,
  notify,
} from "@selfx/ui";
import {
  Check,
  Copy,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  formatShortDate,
  MARKETING_VARIABLES,
  MarketingApiError,
  marketingFetch,
  type MarketingTemplate,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { ConfirmDialog } from "../recipients-drawer";

export default function SmsTemplatesPage() {
  const [templates, setTemplates] = useState<MarketingTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editingTpl, setEditingTpl] = useState<MarketingTemplate | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("promotional");
  const [content, setContent] = useState("");
  const [dltId, setDltId] = useState("");
  const [senderId, setSenderId] = useState("");
  const [saving, setSaving] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketingTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadTemplates = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const res = await marketingFetch<MarketingTemplate[]>(
        "/api/v1/marketing/templates?channel=sms",
      );
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Could not load SMS templates.",
        code: err instanceof MarketingApiError ? err.code : undefined,
        requestId: err instanceof MarketingApiError ? err.requestId : undefined,
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates(false);
  }, [loadTemplates]);

  function openCreateModal() {
    setEditingTpl(null);
    setName("");
    setCategory("promotional");
    setContent("");
    setDltId("");
    setSenderId("");
    setShowModal(true);
  }

  function openEditModal(tpl: MarketingTemplate) {
    setEditingTpl(tpl);
    setName(tpl.name);
    setCategory(tpl.category || "promotional");
    setContent(tpl.content);
    setDltId(String(tpl.meta_payload?.dlt_template_id ?? ""));
    setSenderId(String(tpl.meta_payload?.sender_id ?? ""));
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !content.trim()) {
      notify.error("Template name and SMS message content are required.");
      return;
    }

    setSaving(true);
    try {
      const cleanDlt = dltId.trim();
      const cleanSender = senderId.trim().toUpperCase();
      const metaPayload: Record<string, string> = {};
      if (cleanDlt) metaPayload.dlt_template_id = cleanDlt;
      if (cleanSender) metaPayload.sender_id = cleanSender;

      if (editingTpl) {
        await marketingFetch<{ id: string; updated: boolean }>(
          `/api/v1/marketing/templates/${editingTpl.id}`,
          {
            method: "PUT",
            body: JSON.stringify({
              name: name.trim(),
              category,
              content,
              meta_payload: metaPayload,
            }),
          },
        );
        notify.success(`SMS template "${name.trim()}" updated.`);
      } else {
        await marketingFetch<{ id: string; created: boolean }>(
          "/api/v1/marketing/templates",
          {
            method: "POST",
            body: JSON.stringify({
              channel: "sms",
              name: name.trim(),
              category,
              content,
              meta_payload: Object.keys(metaPayload).length > 0 ? metaPayload : null,
            }),
          },
        );
        notify.success(`SMS template "${name.trim()}" created.`);
      }

      setShowModal(false);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to save SMS template.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await marketingFetch<{ deleted: boolean }>(
        `/api/v1/marketing/templates/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      notify.success(`SMS template "${deleteTarget.name}" removed.`);
      setDeleteTarget(null);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to delete SMS template.",
      );
    } finally {
      setDeleting(false);
    }
  }

  function handleCopy(text: string, id: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    notify.info("SMS template text copied to clipboard.");
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  function insertVar(tag: string) {
    setContent((prev) => {
      if (!prev) return tag;
      return prev.endsWith(" ") || prev.endsWith("\n") ? `${prev}${tag}` : `${prev} ${tag}`;
    });
  }

  const charCount = content.length;
  const hasUnicode = /[^\u0000-\u007F]/.test(content);
  const charsPerPart = hasUnicode ? 70 : 160;
  const smsCount = charCount === 0 ? 0 : Math.ceil(charCount / charsPerPart);

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="SMS Templates"
        subtitle="Manage TRAI DLT-registered SMS messages with dynamic personalization tags and segment counters."
        actionButton={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => void loadTemplates(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Button variant="primary" size="md" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create SMS Template</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load SMS templates"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadTemplates(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Templates Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-60 animate-pulse rounded-2xl border border-line bg-surface"
            />
          ))}
        </div>
      ) : templates.length > 0 ? (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => {
            const tplDltId = String(tpl.meta_payload?.dlt_template_id ?? "").trim();
            const tplSenderId = String(tpl.meta_payload?.sender_id ?? "").trim();
            const hasDlt = tplDltId.length > 0;
            const tplUnicode = /[^\u0000-\u007F]/.test(tpl.content);
            const parts = Math.max(1, Math.ceil(tpl.content.length / (tplUnicode ? 70 : 160)));

            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="shrink-0 rounded-xl bg-amber-50 p-2 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
                        <MessageSquare className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate font-bold text-ink">{tpl.name}</h3>
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-faint">
                          {tpl.category.replaceAll("_", " ")}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(tpl.content, tpl.id)}
                        title="Copy SMS text"
                        className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        {copiedId === tpl.id ? (
                          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(tpl)}
                        title="Edit template"
                        className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(tpl)}
                        title="Delete template"
                        className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 rounded-xl border border-line bg-bg p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink">
                    {tpl.content}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                    <span>
                      {tpl.content.length} chars · {parts} SMS part{parts > 1 ? "s" : ""}
                    </span>
                    {hasDlt ? (
                      <span className="font-mono text-ink">DLT: {tplDltId}</span>
                    ) : null}
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-3 text-[11px]">
                  {hasDlt ? (
                    <StatusBadge status="live" label="DLT Ready">
                      <ShieldCheck className="h-3 w-3" />
                      <span>DLT Ready</span>
                    </StatusBadge>
                  ) : (
                    <StatusBadge status="needs_setup" label="No DLT ID">
                      <ShieldAlert className="h-3 w-3" />
                      <span>No DLT ID</span>
                    </StatusBadge>
                  )}

                  <span className="font-mono text-faint">
                    {tplSenderId ? `${tplSenderId} · ` : ""}
                    {formatShortDate(tpl.created_at)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <MessageSquare className="mx-auto h-10 w-10 text-faint" />
          <h3 className="mt-3 text-sm font-bold text-ink">No SMS templates yet</h3>
          <p className="mt-1 text-xs text-muted">
            Save reusable promotional and loyalty SMS copy with TRAI DLT template IDs for fast broadcasts.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create SMS Template</span>
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-xs">
          <div className="my-6 w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {editingTpl ? "Edit SMS Template" : "Create SMS Template"}
                </h2>
                <p className="text-xs text-muted">
                  Attach your approved TRAI DLT Template ID for instant gateway compliance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="cursor-pointer rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                  Template Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Weekend Store Flash Sale SMS"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="promotional">Promotional</option>
                    <option value="loyalty_rewards">Loyalty Rewards</option>
                    <option value="transactional">Transactional</option>
                    <option value="otp">OTP / Verification</option>
                  </select>
                </div>

                <div>
                  <label className="flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                    Sender Header (Optional)
                    <InfoTooltip
                      title="6-Char Sender ID"
                      content="Optional 6-character TRAI DLT header (e.g. SELFXR) for reference."
                    />
                  </label>
                  <input
                    type="text"
                    maxLength={11}
                    placeholder="e.g. SELFXR"
                    value={senderId}
                    onChange={(e) => setSenderId(e.target.value.toUpperCase())}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs uppercase text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                  TRAI DLT Template ID
                  <InfoTooltip
                    title="DLT Compliance"
                    content="Leave blank if pending DLT approval — the template will be flagged 'No DLT ID' until added."
                  />
                </label>
                <input
                  type="text"
                  placeholder="e.g. 17071618294029182"
                  value={dltId}
                  onChange={(e) => setDltId(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Message Content <span className="text-rose-500">*</span>
                  </label>
                  <span className="font-mono text-[11px] text-faint">
                    {charCount} chars · {smsCount} SMS ({hasUnicode ? "Unicode 70/part" : "GSM 160/part"})
                  </span>
                </div>
                <textarea
                  rows={4}
                  required
                  placeholder="Dear {{customer_name}}, enjoy 20% OFF at {{store_name}} with code {{coupon_code}}! Shop: {{store_url}}"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-xl border border-line bg-bg p-3 font-mono text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-faint">Insert tag:</span>
                  {MARKETING_VARIABLES.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => insertVar(tag)}
                      className="cursor-pointer rounded-lg border border-line bg-surface px-2 py-0.5 font-mono text-[11px] text-muted transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setShowModal(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="md" disabled={saving}>
                  {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : null}
                  <span>{editingTpl ? "Update Template" : "Save Template"}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete SMS Template?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from your SMS template library?`
            : ""
        }
        confirmLabel="Delete Template"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

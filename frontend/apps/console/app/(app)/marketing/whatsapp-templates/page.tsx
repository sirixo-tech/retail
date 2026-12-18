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
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  formatShortDate,
  mapWhatsAppMetaStatus,
  MARKETING_VARIABLES,
  MarketingApiError,
  marketingFetch,
  type MarketingTemplate,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { ConfirmDialog } from "../recipients-drawer";

function extractWhatsAppButtons(
  tpl: MarketingTemplate,
): Array<{ type: string; text: string; url?: string }> {
  const meta = tpl.meta_payload;
  if (!meta) return [];
  if (Array.isArray(meta.buttons) && meta.buttons.length > 0) {
    return meta.buttons.filter((b) => b && typeof b.text === "string" && b.text.trim() !== "");
  }
  if (typeof meta.button_text === "string" && meta.button_text.trim() !== "") {
    return [
      {
        type: "URL",
        text: meta.button_text.trim(),
        url: typeof meta.cta_url === "string" ? meta.cta_url : "{{store_url}}",
      },
    ];
  }
  return [];
}

export default function WhatsAppTemplatesPage() {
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
  const [metaStatus, setMetaStatus] = useState("draft");
  const [headerText, setHeaderText] = useState("");
  const [content, setContent] = useState("");
  const [ctaButtonText, setCtaButtonText] = useState("Shop Online Store");
  const [ctaButtonUrl, setCtaButtonUrl] = useState("{{store_url}}");
  const [saving, setSaving] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketingTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadTemplates = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const res = await marketingFetch<MarketingTemplate[]>(
        "/api/v1/marketing/templates?channel=whatsapp",
      );
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Could not load WhatsApp templates.",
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
    setMetaStatus("draft");
    setHeaderText("");
    setContent("");
    setCtaButtonText("Shop Online Store");
    setCtaButtonUrl("{{store_url}}");
    setShowModal(true);
  }

  function openEditModal(tpl: MarketingTemplate) {
    const btns = extractWhatsAppButtons(tpl);
    setEditingTpl(tpl);
    setName(tpl.name);
    setCategory(tpl.category || "promotional");
    setMetaStatus(String(tpl.meta_payload?.meta_status || "draft").toLowerCase());
    setHeaderText(String(tpl.meta_payload?.header_text ?? ""));
    setContent(tpl.content);
    setCtaButtonText(btns[0]?.text || "");
    setCtaButtonUrl(btns[0]?.url || "{{store_url}}");
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !content.trim()) {
      notify.error("Template name and WhatsApp message body are required.");
      return;
    }

    setSaving(true);
    try {
      const cleanHeader = headerText.trim();
      const cleanBtnText = ctaButtonText.trim();
      const cleanBtnUrl = ctaButtonUrl.trim() || "{{store_url}}";

      const metaPayload = {
        header_type: cleanHeader ? "TEXT" : "NONE",
        header_text: cleanHeader || null,
        button_text: cleanBtnText || null,
        cta_url: cleanBtnText ? cleanBtnUrl : null,
        buttons: cleanBtnText ? [{ type: "URL", text: cleanBtnText, url: cleanBtnUrl }] : [],
        meta_status: metaStatus,
      };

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
        notify.success(`WhatsApp template "${name.trim()}" updated.`);
      } else {
        await marketingFetch<{ id: string; created: boolean }>(
          "/api/v1/marketing/templates",
          {
            method: "POST",
            body: JSON.stringify({
              channel: "whatsapp",
              name: name.trim(),
              category,
              content,
              meta_payload: metaPayload,
            }),
          },
        );
        notify.success(
          `WhatsApp template "${name.trim()}" saved (${mapWhatsAppMetaStatus(metaStatus).label}).`,
        );
      }

      setShowModal(false);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to save WhatsApp template.",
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
      notify.success(`WhatsApp template "${deleteTarget.name}" removed.`);
      setDeleteTarget(null);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to delete WhatsApp template.",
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
    notify.info("WhatsApp template text copied.");
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  function insertVar(tag: string) {
    setContent((prev) => {
      if (!prev) return tag;
      return prev.endsWith(" ") || prev.endsWith("\n") ? `${prev}${tag}` : `${prev} ${tag}`;
    });
  }

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="WhatsApp Templates"
        subtitle="Manage WhatsApp Business message copy, optional headers, CTA buttons, and Meta approval status."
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
              <span>Create WhatsApp Template</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load WhatsApp templates"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadTemplates(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* WhatsApp Templates Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-2xl border border-line bg-surface"
            />
          ))}
        </div>
      ) : templates.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => {
            const buttons = extractWhatsAppButtons(tpl);
            const statusDef = mapWhatsAppMetaStatus(tpl.meta_payload?.meta_status);
            const header = tpl.meta_payload?.header_text;

            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="shrink-0 rounded-xl bg-emerald-50 p-2 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                        <Smartphone className="h-4 w-4" />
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
                        title="Copy message"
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

                  {/* Handset Bubble Preview (Semantic Tokens, Light & Dark Ready) */}
                  <div className="mt-4 rounded-2xl border border-line bg-surface-muted p-3 text-xs">
                    <div className="space-y-2 rounded-xl border border-line bg-surface p-3 shadow-2xs">
                      {header ? (
                        <div className="border-b border-line pb-1.5 font-bold text-ink">
                          {header}
                        </div>
                      ) : null}
                      <p className="whitespace-pre-wrap leading-relaxed text-ink">
                        {tpl.content}
                      </p>
                      {buttons.length > 0 ? (
                        <div className="space-y-1 border-t border-line pt-2">
                          {buttons.map((btn, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-50 py-1.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>{btn.text}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 text-[11px]">
                  <StatusBadge status={statusDef.status} label={statusDef.label} />
                  <span className="text-faint">{formatShortDate(tpl.created_at)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <Smartphone className="mx-auto h-10 w-10 text-faint" />
          <h3 className="mt-3 text-sm font-bold text-ink">No WhatsApp templates yet</h3>
          <p className="mt-1 text-xs text-muted">
            Draft reusable WhatsApp messages with interactive call-to-action buttons and coupon tags.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create WhatsApp Template</span>
            </Button>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-xs">
          <div className="my-6 w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {editingTpl ? "Edit WhatsApp Template" : "Create WhatsApp Template"}
                </h2>
                <p className="text-xs text-muted">
                  New templates start as Draft until approved in your Meta WhatsApp Business Manager.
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
                  placeholder="e.g. Weekend Flash Sale Announcement"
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
                    <option value="win_back">Win-Back</option>
                    <option value="festive">Festive Offer</option>
                    <option value="loyalty_rewards">Loyalty Rewards</option>
                    <option value="utility">Utility / Order Update</option>
                  </select>
                </div>

                <div>
                  <label className="flex items-center text-xs font-semibold uppercase tracking-wider text-muted">
                    Meta Approval Status
                    <InfoTooltip
                      title="Honest Approval Tracking"
                      content="Mark as 'Approved' only after Meta Business Manager approves the matching template."
                    />
                  </label>
                  <select
                    value={metaStatus}
                    onChange={(e) => setMetaStatus(e.target.value)}
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="draft">Draft (Local)</option>
                    <option value="pending_meta">Pending Meta Review</option>
                    <option value="approved">Approved in Meta</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                  Header Text (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. SPECIAL WEEKEND SALE AT {{store_name}}"
                  value={headerText}
                  onChange={(e) => setHeaderText(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                  Message Body <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  placeholder="Hi {{customer_name}}, enjoy exclusive savings at {{store_name}} using code {{coupon_code}}! Shop now: {{store_url}}"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-line bg-bg p-3 font-mono text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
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

              <div className="space-y-2.5 rounded-xl border border-line bg-bg p-3.5">
                <span className="block text-xs font-bold text-ink">
                  Call-To-Action (CTA) Button (Optional)
                </span>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="Button label (e.g. Shop Live Store)"
                    value={ctaButtonText}
                    onChange={(e) => setCtaButtonText(e.target.value)}
                    className="h-9 rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Destination URL (e.g. {{store_url}})"
                    value={ctaButtonUrl}
                    onChange={(e) => setCtaButtonUrl(e.target.value)}
                    className="h-9 rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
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
        title="Delete WhatsApp Template?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from your WhatsApp templates?`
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

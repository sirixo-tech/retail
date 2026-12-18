"use client";

import { Button, ErrorStateBanner, notify } from "@selfx/ui";
import {
  Eye,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  buildSafeEmailPreviewDoc,
  formatShortDate,
  interpolatePreviewText,
  MARKETING_VARIABLES,
  MarketingApiError,
  marketingFetch,
  stripHtmlToPlainText,
  type MarketingTemplate,
} from "../marketing-api";
import { MarketingNav } from "../marketing-nav";
import { ConfirmDialog } from "../recipients-drawer";

export default function EmailTemplatesPage() {
  const [templates, setTemplates] = useState<MarketingTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  // Create / Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [editingTpl, setEditingTpl] = useState<MarketingTemplate | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("promotional");
  const [subject, setSubject] = useState("");
  const [content, setContent] = useState("");
  const [headerImageUrl, setHeaderImageUrl] = useState("");
  const [saving, setSaving] = useState(false);

  // Preview Modal & Delete
  const [previewTpl, setPreviewTpl] = useState<MarketingTemplate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MarketingTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadTemplates = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setLoadError(null);
    try {
      const res = await marketingFetch<MarketingTemplate[]>(
        "/api/v1/marketing/templates?channel=email",
      );
      setTemplates(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setLoadError({
        message:
          err instanceof MarketingApiError
            ? err.message
            : "Could not load email templates.",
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
    setSubject("");
    setContent("");
    setHeaderImageUrl("");
    setShowModal(true);
  }

  function openEditModal(tpl: MarketingTemplate) {
    setEditingTpl(tpl);
    setName(tpl.name);
    setCategory(tpl.category || "promotional");
    setSubject(tpl.subject || "");
    setContent(tpl.content);
    setHeaderImageUrl(String(tpl.meta_payload?.header_image_url ?? ""));
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !subject.trim() || !content.trim()) {
      notify.error("Template name, subject line, and body are required.");
      return;
    }

    setSaving(true);
    try {
      const cleanImg = headerImageUrl.trim();
      const metaPayload = cleanImg ? { header_image_url: cleanImg } : {};

      if (editingTpl) {
        await marketingFetch<{ id: string; updated: boolean }>(
          `/api/v1/marketing/templates/${editingTpl.id}`,
          {
            method: "PUT",
            body: JSON.stringify({
              name: name.trim(),
              category,
              subject: subject.trim(),
              content,
              meta_payload: metaPayload,
            }),
          },
        );
        notify.success(`Email template "${name.trim()}" updated.`);
      } else {
        await marketingFetch<{ id: string; created: boolean }>(
          "/api/v1/marketing/templates",
          {
            method: "POST",
            body: JSON.stringify({
              channel: "email",
              name: name.trim(),
              category,
              subject: subject.trim(),
              content,
              meta_payload: cleanImg ? metaPayload : null,
            }),
          },
        );
        notify.success(`Email template "${name.trim()}" created.`);
      }

      setShowModal(false);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to save email template.",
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
      notify.success(`Email template "${deleteTarget.name}" removed.`);
      setDeleteTarget(null);
      void loadTemplates(false);
    } catch (err) {
      notify.error(
        err instanceof MarketingApiError ? err.message : "Failed to delete email template.",
      );
    } finally {
      setDeleting(false);
    }
  }

  function insertVar(tag: string) {
    setContent((prev) => {
      if (!prev) return tag;
      return prev.endsWith(" ") || prev.endsWith("\n") ? `${prev}${tag}` : `${prev} ${tag}`;
    });
  }

  const editorPreviewDoc = useMemo(
    () =>
      buildSafeEmailPreviewDoc(
        interpolatePreviewText(content),
        headerImageUrl.trim() || null,
      ),
    [content, headerImageUrl],
  );

  const modalPreviewDoc = useMemo(() => {
    if (!previewTpl) return "";
    return buildSafeEmailPreviewDoc(
      interpolatePreviewText(previewTpl.content),
      typeof previewTpl.meta_payload?.header_image_url === "string"
        ? previewTpl.meta_payload.header_image_url
        : null,
    );
  }, [previewTpl]);

  return (
    <div className="space-y-6 pb-12">
      <MarketingNav
        title="Email Templates"
        subtitle="Design HTML newsletters, seasonal drops, and VIP store offers with live sandboxed HTML previews."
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
              <span>Create Email Template</span>
            </Button>
          </div>
        }
      />

      {loadError ? (
        <ErrorStateBanner
          title="Could not load email templates"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadTemplates(true)}
          retrying={refreshing}
        />
      ) : null}

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-64 animate-pulse rounded-2xl border border-line bg-surface"
            />
          ))}
        </div>
      ) : templates.length > 0 ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => {
            const plainSnippet = stripHtmlToPlainText(tpl.content);

            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/40 hover:shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="shrink-0 rounded-xl bg-violet-50 p-2 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400">
                        <Mail className="h-4 w-4" />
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
                        onClick={() => setPreviewTpl(tpl)}
                        title="Preview rendered HTML"
                        className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-surface-muted hover:text-ink"
                      >
                        <Eye className="h-4 w-4" />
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

                  <div className="mt-4 rounded-xl border border-line bg-bg p-3.5">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-faint">
                      Subject
                    </span>
                    <p className="mt-0.5 truncate text-xs font-semibold text-ink">
                      {tpl.subject || "No subject"}
                    </p>
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">
                      {plainSnippet || "HTML email template"}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewTpl(tpl)}
                    className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent hover:underline"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Live HTML Preview</span>
                  </button>
                  <span className="text-faint">{formatShortDate(tpl.created_at)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <Mail className="mx-auto h-10 w-10 text-faint" />
          <h3 className="mt-3 text-sm font-bold text-ink">No email templates yet</h3>
          <p className="mt-1 text-xs text-muted">
            Create responsive HTML email templates for new collections, loyalty perks, and festive offers.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              <span>Create Email Template</span>
            </Button>
          </div>
        </div>
      )}

      {/* Sandboxed HTML Preview Modal */}
      {previewTpl ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line bg-bg px-6 py-4">
              <div className="min-w-0">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-accent">
                  Sandboxed Email Preview
                </span>
                <h2 className="truncate text-base font-bold text-ink">{previewTpl.name}</h2>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTpl(null)}
                aria-label="Close preview"
                className="cursor-pointer rounded-xl p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-6">
              <div className="rounded-xl border border-line bg-bg px-4 py-3 text-xs">
                <span className="font-semibold text-muted">Subject: </span>
                <span className="font-bold text-ink">
                  {interpolatePreviewText(previewTpl.subject || "")}
                </span>
              </div>

              <div className="overflow-hidden rounded-2xl border border-line bg-white">
                <iframe
                  title={`Email preview: ${previewTpl.name}`}
                  sandbox=""
                  srcDoc={modalPreviewDoc}
                  className="h-[420px] w-full border-0 bg-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line bg-bg px-6 py-3.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const tpl = previewTpl;
                  setPreviewTpl(null);
                  openEditModal(tpl);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit Template</span>
              </Button>
              <Button variant="primary" size="sm" onClick={() => setPreviewTpl(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Create / Edit Modal with Live Sandboxed HTML Preview */}
      {showModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/55 p-4 backdrop-blur-xs">
          <div className="my-6 w-full max-w-5xl overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line bg-bg px-6 py-4">
              <div>
                <h2 className="text-lg font-bold text-ink">
                  {editingTpl ? "Edit Email Template" : "Create Email Template"}
                </h2>
                <p className="text-xs text-muted">
                  Write HTML or plain text on the left and inspect the sanitized render live on the right.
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

            <div className="grid max-h-[82vh] grid-cols-1 overflow-y-auto lg:grid-cols-12">
              <form
                onSubmit={handleSave}
                className="space-y-4 border-b border-line p-6 lg:col-span-6 lg:border-b-0 lg:border-r"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                      Template Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. VIP Weekend Showcase"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                    />
                  </div>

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
                      <option value="newsletter">Newsletter</option>
                      <option value="win_back">Win-Back</option>
                      <option value="festive">Festive Sale</option>
                      <option value="loyalty_rewards">Loyalty Rewards</option>
                      <option value="transactional">Transactional</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Subject Line <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Exclusive 20% OFF for {{customer_name}} at {{store_name}}"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Header Banner Image URL (Optional)
                  </label>
                  <input
                    type="url"
                    placeholder="https://..."
                    value={headerImageUrl}
                    onChange={(e) => setHeaderImageUrl(e.target.value)}
                    className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">
                    Email HTML / Body <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    rows={8}
                    required
                    placeholder="<h2>Hello {{customer_name}},</h2><p>Enjoy special member offers at <strong>{{store_name}}</strong> using code <strong>{{coupon_code}}</strong>.</p>"
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-line bg-bg p-3 font-mono text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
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

              {/* Live Sandboxed Preview Side */}
              <div className="flex flex-col bg-bg p-6 lg:col-span-6">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted">
                    Live Sandboxed HTML Preview
                  </span>
                  <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[10.5px] font-semibold text-muted">
                    Scripts Blocked
                  </span>
                </div>
                <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                  <div className="border-b border-line bg-surface-muted/60 px-4 py-2.5 text-xs">
                    <span className="text-[10.5px] font-semibold uppercase text-faint">
                      Subject:
                    </span>
                    <p className="truncate font-bold text-ink">
                      {interpolatePreviewText(subject) || "Enter email subject line..."}
                    </p>
                  </div>
                  <iframe
                    title="Live email template HTML preview"
                    sandbox=""
                    srcDoc={editorPreviewDoc}
                    className="min-h-[340px] w-full flex-1 border-0 bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Email Template?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from your email template library?`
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

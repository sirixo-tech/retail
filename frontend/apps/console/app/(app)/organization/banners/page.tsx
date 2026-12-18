"use client";

import { Button, confirmAction, DatePicker, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  Pencil,
  Plus,
  RefreshCw,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function apiFetch<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": xsrfToken(),
      ...(init?.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

type BannerItem = {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string;
  cta_label: string | null;
  cta_url: string | null;
  target_tenant_id: string | null;
  target_store_name: string | null;
  target_store_slug: string | null;
  sort_order: number;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
};

type BannersPayload = {
  banners: BannerItem[];
  stats: { total: number; active: number; inactive: number };
  member_stores: { id: string; name: string; slug: string }[];
};

export default function OrganizationBannersPage() {
  const [data, setData] = useState<BannersPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BannerItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [ctaLabel, setCtaLabel] = useState("Shop now");
  const [ctaUrl, setCtaUrl] = useState("");
  const [targetTenantId, setTargetTenantId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [isActive, setIsActive] = useState(true);

  const loadBanners = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: BannersPayload }>("/api/v1/organization/banners");
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load promo banners.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBanners();
  }, [loadBanners]);

  function openAdd() {
    setEditing(null);
    setTitle("");
    setSubtitle("");
    setImageUrl("");
    setCtaLabel("Shop now");
    setCtaUrl("");
    setTargetTenantId("");
    setStartsAt("");
    setEndsAt("");
    setIsActive(true);
    setModalOpen(true);
  }

  function openEdit(b: BannerItem) {
    setEditing(b);
    setTitle(b.title);
    setSubtitle(b.subtitle || "");
    setImageUrl(b.image_url);
    setCtaLabel(b.cta_label || "Shop now");
    setCtaUrl(b.cta_url || "");
    setTargetTenantId(b.target_tenant_id || "");
    setStartsAt(b.starts_at ? b.starts_at.slice(0, 10) : "");
    setEndsAt(b.ends_at ? b.ends_at.slice(0, 10) : "");
    setIsActive(Boolean(b.is_active));
    setModalOpen(true);
  }

  async function handleImageUpload(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "banner");
      const res = await fetch("/api/v1/organization/media", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.url) {
        throw new Error(json?.error?.message || "Image upload failed.");
      }
      setImageUrl(json.data.url);
      notify.success("Banner image uploaded.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !imageUrl.trim()) {
      notify.error("Banner title and image are required.");
      return;
    }
    setSaving(true);
    try {
      const body = {
        title: title.trim(),
        subtitle: subtitle.trim() || null,
        image_url: imageUrl.trim(),
        cta_label: ctaLabel.trim() || "Shop now",
        cta_url: ctaUrl.trim() || null,
        target_tenant_id: targetTenantId || null,
        starts_at: startsAt || null,
        ends_at: endsAt || null,
        is_active: isActive,
      };
      const res = editing
        ? await apiFetch<{ data: BannersPayload }>(`/api/v1/organization/banners/${editing.id}`, {
            method: "PUT",
            body: JSON.stringify(body),
          })
        : await apiFetch<{ data: BannersPayload }>("/api/v1/organization/banners", {
            method: "POST",
            body: JSON.stringify(body),
          });
      setData(res.data);
      setModalOpen(false);
      notify.success(editing ? "Promo banner updated." : "Promo banner created.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save promo banner.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(b: BannerItem) {
    const confirmed = await confirmAction({
      title: "Delete promo banner?",
      message: `Delete promo banner "${b.title}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      const res = await apiFetch<{ data: BannersPayload }>(`/api/v1/organization/banners/${b.id}`, {
        method: "DELETE",
      });
      setData(res.data);
      notify.success("Promo banner deleted.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to delete banner.");
    }
  }

  async function toggleActive(b: BannerItem) {
    try {
      const res = await apiFetch<{ data: BannersPayload }>(`/api/v1/organization/banners/${b.id}`, {
        method: "PUT",
        body: JSON.stringify({ is_active: !b.is_active }),
      });
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to update banner status.");
    }
  }

  async function moveBanner(idx: number, dir: -1 | 1) {
    const list = data?.banners ?? [];
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const ids = list.map((b) => b.id);
    [ids[idx], ids[target]] = [ids[target]!, ids[idx]!];
    try {
      const res = await apiFetch<{ data: BannersPayload }>("/api/v1/organization/banners/reorder", {
        method: "POST",
        body: JSON.stringify({ ordered_ids: ids }),
      });
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to reorder banners.");
    }
  }

  const stats = data?.stats ?? { total: 0, active: 0, inactive: 0 };
  const banners = data?.banners ?? [];

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<ImageIcon className="h-5 w-5" />}
        title="Promo banners"
        description="Highlight seasonal campaigns, anchor stores, and hub offers on your public organization storefront."
        chips={[
          { label: `${stats.total} total` },
          { label: `${stats.active} active`, tone: "success" },
          { label: `${stats.inactive} paused`, tone: "neutral" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadBanners()} disabled={loading} className="cursor-pointer">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="primary" onClick={openAdd} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Add banner
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 animate-pulse">
          {[1, 2].map((i) => (
            <div key={i} className="h-60 rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      ) : banners.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <ImageIcon className="mx-auto h-9 w-9 text-muted/60" />
          <p className="mt-2.5 text-sm font-semibold text-ink">No promotional banners yet</p>
          <p className="mt-1 text-xs text-muted">
            Create hero carousel cards linking shoppers straight to featured member stores or seasonal collections.
          </p>
          <div className="mt-4">
            <Button variant="primary" onClick={openAdd} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Create first banner
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {banners.map((b, idx) => (
            <article key={b.id} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="relative aspect-[16/7] w-full bg-bg">
                <img src={b.image_url} alt={b.title} className="h-full w-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                <div className="absolute left-3.5 top-3.5">
                  <StatusBadge status={b.is_active ? "active" : "inactive"} />
                </div>
                <div className="absolute inset-x-4 bottom-3.5 text-white">
                  <h3 className="text-base font-bold leading-snug">{b.title}</h3>
                  {b.subtitle ? <p className="mt-0.5 line-clamp-1 text-xs text-white/85">{b.subtitle}</p> : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 text-xs text-muted">
                  {b.target_store_name ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-ink">
                      <Store className="h-3.5 w-3.5 text-accent" />
                      Links to {b.target_store_name}
                    </span>
                  ) : b.cta_url ? (
                    <span className="truncate font-mono">{b.cta_url}</span>
                  ) : (
                    <span>Informational banner</span>
                  )}
                  {b.starts_at || b.ends_at ? (
                    <p className="mt-0.5 text-[11px]">
                      Schedule: {b.starts_at ? b.starts_at.slice(0, 10) : "Now"} → {b.ends_at ? b.ends_at.slice(0, 10) : "Always"}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => void moveBanner(idx, -1)}
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-bg text-muted hover:text-ink disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === banners.length - 1}
                    onClick={() => void moveBanner(idx, 1)}
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-line bg-bg text-muted hover:text-ink disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <Button variant="secondary" size="sm" onClick={() => void toggleActive(b)} className="cursor-pointer">
                    {b.is_active ? "Pause" : "Activate"}
                  </Button>
                  <button
                    type="button"
                    onClick={() => openEdit(b)}
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-accent/25 bg-accent-soft text-accent hover:bg-accent hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(b)}
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Add/Edit Banner Modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-base font-bold text-ink">{editing ? "Edit promo banner" : "Add promo banner"}</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSave(e)} className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Banner image *</label>
                {imageUrl ? (
                  <div className="relative mb-2 aspect-[16/6] overflow-hidden rounded-xl border border-line">
                    <img src={imageUrl} alt="Banner preview" className="h-full w-full object-cover" />
                  </div>
                ) : null}
                <div className="flex gap-2">
                  <input
                    required
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="Upload an image or paste URL..."
                    className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="cursor-pointer"
                  >
                    <Upload className="h-4 w-4" />
                    {uploading ? "Uploading..." : "Upload"}
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleImageUpload(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Headline *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Weekend Mega Sale — Up to 30% Off"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Subtitle</label>
                <input
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  placeholder="Valid across Ground Floor grocery and electronics stores"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">CTA button label</label>
                  <input
                    value={ctaLabel}
                    onChange={(e) => setCtaLabel(e.target.value)}
                    placeholder="Shop now"
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Link to member store</label>
                  <select
                    value={targetTenantId}
                    onChange={(e) => setTargetTenantId(e.target.value)}
                    className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  >
                    <option value="">None / Custom URL</option>
                    {(data?.member_stores ?? []).map((ms) => (
                      <option key={ms.id} value={ms.id}>
                        {ms.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!targetTenantId ? (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Custom destination URL (optional)</label>
                  <input
                    value={ctaUrl}
                    onChange={(e) => setCtaUrl(e.target.value)}
                    placeholder="https://..."
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Start date (optional)</label>
                  <DatePicker value={startsAt} onChange={setStartsAt} placeholder="Starts immediately" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">End date (optional)</label>
                  <DatePicker value={endsAt} onChange={setEndsAt} placeholder="No end date" />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-accent"
                />
                Show on public organization directory immediately
              </label>

              <div className="flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)} className="cursor-pointer">
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={saving} className="cursor-pointer">
                  {saving ? "Saving..." : editing ? "Save banner" : "Create banner"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

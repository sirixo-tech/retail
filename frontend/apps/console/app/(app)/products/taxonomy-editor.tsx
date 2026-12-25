"use client";

import {
  AiImageButton,
  FieldError,
  focusFirstInvalidField,
  mapServerValidationErrors,
  notify,
  type FieldErrors,
} from "@selfx/ui";
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Eye,
  FolderTree,
  Globe,
  Image as ImageIcon,
  Layers,
  Minus,
  Plus,
  Save,
  Tag,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { extractApiError, safeParseJson } from "@/lib/ai-helpers";

export type TaxonomyKind = "category" | "subcategory" | "brand";

interface ParentCat {
  id: string;
  name: string;
}

const META: Record<
  TaxonomyKind,
  {
    singular: string;
    plural: string;
    backHref: string;
    listApi: string;
    aiEntity: "category" | "subcategory" | "brand";
    Icon: typeof FolderTree;
    placeholder: string;
  }
> = {
  category: {
    singular: "category",
    plural: "categories",
    backHref: "/products/categories",
    listApi: "/api/v1/catalog/own/categories",
    aiEntity: "category",
    Icon: FolderTree,
    placeholder: "e.g. Beverages, Groceries, Personal Care",
  },
  subcategory: {
    singular: "sub-category",
    plural: "sub-categories",
    backHref: "/products/subcategories",
    listApi: "/api/v1/catalog/own/categories",
    aiEntity: "subcategory",
    Icon: Layers,
    placeholder: "e.g. Cold Drinks, Organic Snacks",
  },
  brand: {
    singular: "brand",
    plural: "brands",
    backHref: "/products/brands",
    listApi: "/api/v1/catalog/own/brands",
    aiEntity: "brand",
    Icon: Tag,
    placeholder: "e.g. FreshHarvest, PureLeaf",
  },
};

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function TaxonomyEditorPage({
  kind,
  editId,
}: {
  kind: TaxonomyKind;
  editId?: string;
}) {
  const router = useRouter();
  const meta = META[kind];
  const Icon = meta.Icon;
  const isEdit = Boolean(editId);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState("");
  const [website, setWebsite] = useState("");
  const [defaultTaxPct, setDefaultTaxPct] = useState("");
  const [visible, setVisible] = useState(true);
  const [position, setPosition] = useState(0);
  const [imageUrl, setImageUrl] = useState("");
  const [generatedMediaId, setGeneratedMediaId] = useState<string | null>(null);
  const [generatedMediaUrl, setGeneratedMediaUrl] = useState<string>("");
  const [generatingAiImage, setGeneratingAiImage] = useState(false);
  const [parents, setParents] = useState<ParentCat[]>([]);

  const [loading, setLoading] = useState(isEdit || kind === "subcategory");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    async function init() {
      try {
        if (kind === "subcategory") {
          const res = await fetch("/api/v1/catalog/own/categories", {
            credentials: "include",
            headers: { Accept: "application/json" },
          });
          if (res.ok) {
            const body = await res.json();
            const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
            setParents(list.filter((c: any) => !c.parent_id && String(c.id) !== String(editId ?? "")));
          }
        }
        if (isEdit && editId) {
          const res = await fetch(meta.listApi, {
            credentials: "include",
            headers: { Accept: "application/json" },
          });
          if (res.ok) {
            const body = await res.json();
            const list = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
            const found = list.find((item: any) => String(item.id) === String(editId));
            if (found) {
              setName(found.name || "");
              setSlug(found.slug || "");
              setSlugTouched(true);
              setDescription(found.description || "");
              setParentId(found.parent_id || found.category_id || "");
              setWebsite(found.website || "");
              setDefaultTaxPct(found.default_tax_pct != null ? String(found.default_tax_pct) : "");
              setVisible(
                found.is_available !== false &&
                  (found.status ?? "active") === "active" &&
                  found.is_visible !== false &&
                  found.online_visible !== false,
              );
              setPosition(Number(found.sort_order ?? found.position ?? 0));
              setImageUrl(found.image || found.image_url || found.logo_url || "");
            }
          }
        }
      } finally {
        setLoading(false);
      }
    }
    void init();
  }, [kind, isEdit, editId, meta.listApi]);

  const handleSave = useCallback(async () => {
    const nextErrors: FieldErrors = {};
    if (!name.trim()) {
      nextErrors.name = `Please enter a ${meta.singular} name.`;
    }
    if (kind === "subcategory" && !parentId) {
      nextErrors.parent_id = "Please select a parent category.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      focusFirstInvalidField(nextErrors);
      return;
    }

    setSaving(true);
    try {
      const trimmedImage = imageUrl.trim() || null;
      const payload: Record<string, any> = {
        name: name.trim(),
        slug: (slug.trim() || slugify(name)).slice(0, 120),
        description: description.trim() || null,
        is_available: visible,
        status: visible ? "active" : "inactive",
        is_visible: visible,
        online_visible: visible,
        kiosk_visible: visible,
        sort_order: position,
        position,
        image: trimmedImage,
        image_url: trimmedImage,
      };
      if (kind === "subcategory") {
        payload.parent_id = parentId;
      }
      if (kind === "brand") {
        payload.logo_url = trimmedImage;
        payload.website = website.trim() || null;
      }
      if (kind === "category" && defaultTaxPct.trim() !== "") {
        payload.default_tax_pct = Number(defaultTaxPct);
      }

      const url = isEdit && editId ? `${meta.listApi}/${editId}` : meta.listApi;
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const body = (await safeParseJson<{ data?: { id?: string }; id?: string; error?: { message?: string }; message?: string }>(res)) ?? {};
      if (!res.ok) {
        setErrors(mapServerValidationErrors(body, `Could not save ${meta.singular}.`));
        return;
      }
      if (generatedMediaId && trimmedImage && (!generatedMediaUrl || trimmedImage === generatedMediaUrl)) {
        const savedEntityId = editId || body?.data?.id || body?.id || null;
        await fetch(`/api/v1/ai/generate-image/${encodeURIComponent(generatedMediaId)}/apply`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": getCsrfToken(),
          },
          body: JSON.stringify({ entity_id: savedEntityId || null }),
        }).catch(() => {});
        setGeneratedMediaId(null);
        setGeneratedMediaUrl("");
      }
      setDirty(false);
      notify.ok(`${isEdit ? "Updated" : "Created"} ${meta.singular} "${name.trim()}".`);
      router.push(meta.backHref);
    } catch {
      notify.error(`Network error while saving ${meta.singular}.`);
    } finally {
      setSaving(false);
    }
  }, [name, slug, description, parentId, website, defaultTaxPct, visible, position, imageUrl, generatedMediaId, generatedMediaUrl, kind, isEdit, editId, meta, router]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      notify.error("Image must be 2 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageUrl(reader.result);
        setGeneratedMediaId(null);
        setGeneratedMediaUrl("");
        setDirty(true);
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-20">
      {/* Back link & Header matching Image 9 */}
      <div className="space-y-3">
        <Link
          href={meta.backHref}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
        >
          <ArrowLeft size={14} />
          <span>Back to {meta.plural}</span>
        </Link>

        <div className="flex items-start gap-3.5">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Icon size={20} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink capitalize">
              {isEdit ? `Edit ${meta.singular}` : `Add ${meta.singular}`}
            </h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Configure name, online store visibility, sort position, and cover visual for your retail catalog.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                  visible
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-line bg-surface-muted text-muted"
                }`}
              >
                <Eye size={12} />
                {visible ? "Available (All Channels)" : "Hidden (All Channels)"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-sm text-muted">
          Loading {meta.singular}...
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left 8 cols: Basics + Cover Image / AI */}
          <div className="space-y-5 lg:col-span-8">
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="border-b border-line pb-3">
                <h2 className="text-[14.5px] font-semibold text-ink">Basics</h2>
                <p className="text-xs text-muted">
                  Name, URL slug, visibility, and display position in your retail catalog.
                </p>
              </div>

              {kind === "subcategory" && (
                <div>
                  <label htmlFor="parent_id" className="block text-xs font-semibold text-ink">
                    Parent category *
                  </label>
                  <select
                    id="parent_id"
                    name="parent_id"
                    value={parentId}
                    onChange={(e) => {
                      setParentId(e.target.value);
                      setDirty(true);
                      setErrors((p) => ({ ...p, parent_id: "" }));
                    }}
                    className={`mt-1 h-10 w-full rounded-xl border bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent ${
                      errors.parent_id ? "border-rose-400" : "border-line"
                    }`}
                  >
                    <option value="">Select parent category...</option>
                    {parents.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <FieldError message={errors.parent_id} />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="name" className="block text-xs font-semibold text-ink capitalize">
                    {meta.singular} name *
                  </label>
                  <span className="text-[11px] tabular-nums text-faint">{name.length}/120</span>
                </div>
                <input
                  id="name"
                  name="name"
                  type="text"
                  maxLength={120}
                  value={name}
                  onChange={(e) => {
                    const v = e.target.value;
                    setName(v);
                    if (!slugTouched) setSlug(slugify(v));
                    setDirty(true);
                    setErrors((p) => ({ ...p, name: "" }));
                  }}
                  placeholder={meta.placeholder}
                  className={`mt-1 h-10 w-full rounded-xl border bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent ${
                    errors.name ? "border-rose-400" : "border-line"
                  }`}
                />
                <FieldError message={errors.name} />
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label htmlFor="slug" className="block text-xs font-semibold text-ink">
                    URL Slug
                  </label>
                  <input
                    id="slug"
                    name="slug"
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setSlugTouched(true);
                      setDirty(true);
                    }}
                    placeholder="auto-generated"
                    className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-accent"
                  />
                </div>

                {kind === "brand" ? (
                  <div>
                    <label htmlFor="website" className="block text-xs font-semibold text-ink">
                      Brand Website (optional)
                    </label>
                    <input
                      id="website"
                      name="website"
                      type="url"
                      value={website}
                      onChange={(e) => {
                        setWebsite(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="https://example.com"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                ) : kind === "category" ? (
                  <div>
                    <label htmlFor="default_tax_pct" className="block text-xs font-semibold text-ink">
                      Default GST / Tax % (optional)
                    </label>
                    <input
                      id="default_tax_pct"
                      name="default_tax_pct"
                      type="number"
                      step="0.5"
                      min="0"
                      max="28"
                      value={defaultTaxPct}
                      onChange={(e) => {
                        setDefaultTaxPct(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="e.g. 5, 12, 18"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] tabular-nums text-ink outline-none focus:border-accent"
                    />
                  </div>
                ) : null}
              </div>

              <div>
                <label htmlFor="description" className="block text-xs font-semibold text-ink">
                  Description (optional)
                </label>
                <textarea
                  id="description"
                  name="description"
                  rows={2}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    setDirty(true);
                  }}
                  placeholder={`Short description for this ${meta.singular}...`}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
                />
              </div>

              {/* Visibility + Position Row matching Image 9 */}
              <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 p-3">
                  <div>
                    <p className="text-[12.5px] font-semibold text-ink">Available (All Channels)</p>
                    <p className="text-[11px] text-muted">Controls availability across POS, Online Store, Kiosk &amp; App.</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={visible}
                    aria-label="Toggle availability across all channels"
                    onClick={() => {
                      setVisible((v) => !v);
                      setDirty(true);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      visible ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        visible ? "translate-x-5.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink">Position</label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPosition((p) => Math.max(0, p - 1));
                        setDirty(true);
                      }}
                      className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      <Minus size={14} />
                    </button>
                    <input
                      type="number"
                      min={0}
                      value={position}
                      onChange={(e) => {
                        setPosition(Math.max(0, Number(e.target.value) || 0));
                        setDirty(true);
                      }}
                      className="h-9 flex-1 rounded-xl border border-line bg-bg text-center text-sm font-semibold tabular-nums text-ink outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setPosition((p) => p + 1);
                        setDirty(true);
                      }}
                      className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-muted cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-faint">Lower numbers appear first in your storefront.</p>
                </div>
              </div>
            </section>

            {/* Cover Image / Brand Logo + Generate with AI */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div>
                  <h2 className="text-[14.5px] font-semibold text-ink">
                    {kind === "brand" ? "Brand logo" : "Cover image"}
                  </h2>
                  <p className="text-xs text-muted">
                    Optional. Shown on storefront collections and section headers (PNG, JPG, WebP up to 2 MB).
                  </p>
                </div>
                <AiImageButton
                  entity={meta.aiEntity}
                  loading={generatingAiImage}
                  disabled={!name.trim() || generatingAiImage}
                  onClick={async () => {
                    if (generatingAiImage) return;
                    if (!name.trim()) {
                      notify.error(`Enter a ${meta.singular} name first.`);
                      return;
                    }
                    setGeneratingAiImage(true);
                    try {
                      const res = await fetch("/api/v1/ai/generate-image", {
                        method: "POST",
                        credentials: "include",
                        headers: {
                          "Content-Type": "application/json",
                          Accept: "application/json",
                          "X-XSRF-TOKEN": getCsrfToken(),
                        },
                        body: JSON.stringify({ entity_type: meta.aiEntity, name: name.trim() }),
                      });
                      const body = await safeParseJson<{
                        data?: {
                          id?: string;
                          preview_url?: string;
                          image_url?: string;
                          url?: string;
                        };
                        url?: string;
                        error?: { message?: string };
                        message?: string;
                      }>(res);
                      const url =
                        body?.data?.preview_url ??
                        body?.data?.image_url ??
                        body?.data?.url ??
                        body?.url;
                      if (res.ok && url) {
                        const resolvedUrl = String(url);
                        setImageUrl(resolvedUrl);
                        setGeneratedMediaId(body?.data?.id ? String(body.data.id) : null);
                        setGeneratedMediaUrl(resolvedUrl);
                        setDirty(true);
                        notify.ok("AI image generated.");
                      } else {
                        notify.error(
                          extractApiError(body, res.status, "Could not generate image."),
                        );
                      }
                    } catch {
                      notify.error("Network error while generating image.");
                    } finally {
                      setGeneratingAiImage(false);
                    }
                  }}
                />
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line bg-bg/50 px-6 py-8 text-center transition hover:border-accent/50">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={name || meta.singular}
                    className="mb-3 h-28 w-28 rounded-xl object-cover shadow-xs"
                  />
                ) : (
                  <Upload size={22} className="mb-2 text-muted" />
                )}
                <p className="text-xs font-semibold text-ink">
                  {imageUrl ? "Click to replace image" : "Click to upload or drag and drop"}
                </p>
                <p className="mt-0.5 text-[11px] text-faint">PNG, JPG, WebP up to 2 MB</p>
                <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
              </label>
            </section>
          </div>

          {/* Right 4 cols: Sticky Online Store Live Preview + Setup Checklist */}
          <div className="lg:col-span-4">
            <div className="sticky top-6 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[14px] font-semibold text-ink">Live preview</h2>
                  <p className="text-[11.5px] text-muted">How this appears in your Online Store</p>
                </div>
                <Globe size={15} className="text-muted" />
              </div>

              {/* Mobile Storefront Card Mock */}
              <div className="overflow-hidden rounded-2xl border-2 border-ink/80 bg-bg p-3">
                <div className="relative flex h-32 items-end overflow-hidden rounded-xl bg-surface-muted p-3">
                  {imageUrl ? (
                    <img
                      src={imageUrl}
                      alt="Preview"
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-muted/40">
                      <ImageIcon size={32} />
                    </div>
                  )}
                  <div className="relative z-10 w-full rounded-lg bg-black/55 px-2.5 py-1.5 backdrop-blur-xs">
                    <p className="truncate text-xs font-semibold text-white">
                      {name.trim() || `New ${meta.singular}`}
                    </p>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <span className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-accent-ink">
                    {name.trim() || `New ${meta.singular}`}
                  </span>
                  <span className="rounded-md bg-surface px-2 py-0.5 text-[10px] text-muted border border-line">
                    Featured
                  </span>
                </div>
              </div>

              {/* Setup Checklist */}
              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  Setup checklist
                </p>
                {[
                  { label: `${meta.singular} name set`, done: name.trim().length > 0 },
                  { label: kind === "brand" ? "Brand logo added" : "Cover image added", done: Boolean(imageUrl) },
                  { label: "Available across all channels", done: visible },
                ].map((c) => (
                  <div key={c.label} className="flex items-center gap-2 text-xs">
                    {c.done ? (
                      <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                    ) : (
                      <Circle size={14} className="shrink-0 text-faint" />
                    )}
                    <span className={c.done ? "font-medium text-ink" : "text-muted"}>{c.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Save Bar matching Image 9 */}
      <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
            <Icon size={16} />
          </div>
          <div>
            <p className="text-[13px] font-semibold text-ink capitalize">
              {isEdit ? `Edit ${meta.singular}` : `Add ${meta.singular}`}
            </p>
            <p className="text-[11.5px] text-muted">
              {dirty ? "Unsaved changes" : "All changes saved"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden items-center gap-1 text-xs text-faint sm:inline-flex">
            <kbd className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px]">⌘S</kbd>
            to save
          </span>
          <Link
            href={meta.backHref}
            className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            Cancel
          </Link>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Save size={14} />
            {saving ? "Saving..." : isEdit ? "Save changes" : `Create ${meta.singular}`}
          </button>
        </div>
      </div>
    </div>
  );
}

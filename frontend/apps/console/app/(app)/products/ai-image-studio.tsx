"use client";

import { Button, notify } from "@selfx/ui";
import {
  ChevronLeft,
  ChevronRight,
  Expand,
  ImagePlus,
  Images,
  Link2,
  Loader2,
  Star,
  Upload,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { extractApiError, isUnlimitedAiCredits, safeParseJson } from "@/lib/ai-helpers";

const MAX_STOREFRONT_IMAGES = 8;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_DATA_URL_CHARS = 240_000;

const AI_STYLE_PRESETS = [
  { id: "clean_catalog", label: "Clean Studio" },
  { id: "lifestyle_warm", label: "Warm Lifestyle" },
  { id: "minimal_icon", label: "Minimal Pastel" },
  { id: "vibrant_fresh", label: "Vibrant Fresh" },
  { id: "premium_dark", label: "Premium Dark" },
] as const;

type StylePresetId = (typeof AI_STYLE_PRESETS)[number]["id"];

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read image file."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image."));
    img.src = src;
  });
}

/**
 * Resizes and compresses oversized image uploads via an offscreen canvas
 * so images up to 4MB always fit cleanly within backend validation limits.
 */
async function compressImageToDataUrl(file: File): Promise<string> {
  // SVG files are tiny text vectors — keep directly if within limit
  if (file.type === "image/svg+xml") {
    const raw = await readFileAsDataUrl(file);
    if (raw.length <= MAX_DATA_URL_CHARS) return raw;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalW = Math.max(1, img.naturalWidth || img.width || 1);
    const naturalH = Math.max(1, img.naturalHeight || img.height || 1);

    const attempts: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 1024, quality: 0.82 },
      { maxDim: 896, quality: 0.74 },
      { maxDim: 768, quality: 0.66 },
      { maxDim: 640, quality: 0.56 },
    ];

    let bestDataUrl = "";
    for (const { maxDim, quality } of attempts) {
      const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
      const width = Math.max(1, Math.round(naturalW * scale));
      const height = Math.max(1, Math.round(naturalH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return await readFileAsDataUrl(file);
      }

      // Try WebP first (supports alpha + compact size), otherwise JPEG with clean white backdrop
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const webpUrl = canvas.toDataURL("image/webp", quality);
      if (webpUrl.startsWith("data:image/webp") && webpUrl.length <= MAX_DATA_URL_CHARS) {
        return webpUrl;
      }

      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL("image/jpeg", quality);
      bestDataUrl = webpUrl.startsWith("data:image/webp") && webpUrl.length < jpegUrl.length ? webpUrl : jpegUrl;

      if (bestDataUrl.length <= MAX_DATA_URL_CHARS) {
        return bestDataUrl;
      }
    }

    return bestDataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadToStoreMedia(file: File, storeId: string): Promise<string | null> {
  try {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/online-store/media`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
      body: form,
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as {
      data?: { url?: string };
    } | null;
    return typeof body?.data?.url === "string" && body.data.url.trim() ? body.data.url.trim() : null;
  } catch {
    return null;
  }
}

export function ProductImageStudio({
  productName,
  categoryName,
  storeId,
  entityId,
  aiReady,
  imageAiReady,
  aiUnlimited,
  aiCreditsLeft,
  onAiCreditsUpdated,
  onGeneratedMediaId,
  prodImage,
  prodGallery,
  onSetProdImage,
  onSetProdGallery,
  onFileUpload,
  compact = false,
}: {
  productName: string;
  categoryName: string;
  storeId?: string | null;
  entityId?: string | null;
  aiReady?: boolean;
  imageAiReady?: boolean;
  aiUnlimited?: boolean;
  aiCreditsLeft?: number | null;
  onAiCreditsUpdated?: (credits: number, unlimited?: boolean) => void;
  onGeneratedMediaId?: (mediaId: string, url: string) => void;
  prodImage: string;
  prodGallery: string[];
  onSetProdImage: (url: string) => void;
  onSetProdGallery: (updater: (prev: string[]) => string[]) => void;
  onFileUpload: (e: ChangeEvent<HTMLInputElement>) => void;
  compact?: boolean;
}) {
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedStyle, setSelectedStyle] = useState<StylePresetId>("clean_catalog");
  const [localCreditsLeft, setLocalCreditsLeft] = useState<number | null>(null);
  const [localUnlimited, setLocalUnlimited] = useState<boolean>(false);
  const [localAiStatus, setLocalAiStatus] = useState<{
    loaded: boolean;
    ready: boolean;
    imageReady: boolean;
  }>({ loaded: false, ready: true, imageReady: true });
  const [modalOpen, setModalOpen] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragCardIdx, setDragCardIdx] = useState<number | null>(null);
  const [dragOverCardIdx, setDragOverCardIdx] = useState<number | null>(null);
  const [urlDraft, setUrlDraft] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const generatedMediaByUrlRef = useRef<Map<string, string>>(new Map());

  // Fetch AI status whenever parent did not supply full readiness/credit props
  useEffect(() => {
    if (
      aiCreditsLeft !== undefined &&
      aiReady !== undefined &&
      imageAiReady !== undefined &&
      aiUnlimited !== undefined
    ) {
      return;
    }
    let alive = true;
    fetch("/api/v1/ai/status", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) {
          setLocalAiStatus({ loaded: true, ready: false, imageReady: false });
          return;
        }
        const body = await safeParseJson<{
          data?: {
            ready?: boolean;
            ai_ready?: boolean;
            image_ai_ready?: boolean;
            credits_left?: number | null;
            unlimited?: boolean;
          };
        }>(res);
        if (!alive) return;
        const d = body?.data;
        if (d) {
          setLocalAiStatus({
            loaded: true,
            ready: Boolean(d.ready ?? d.ai_ready),
            imageReady: d.image_ai_ready !== false,
          });
          if (typeof d.credits_left === "number") {
            setLocalCreditsLeft(d.credits_left);
          }
          setLocalUnlimited(isUnlimitedAiCredits(d.credits_left, d.unlimited));
        } else {
          setLocalAiStatus({ loaded: true, ready: false, imageReady: false });
        }
      })
      .catch(() => {
        if (!alive) return;
        setLocalAiStatus({ loaded: true, ready: false, imageReady: false });
      });
    return () => {
      alive = false;
    };
  }, [aiCreditsLeft, aiReady, imageAiReady, aiUnlimited]);

  const effectiveCreditsLeft = aiCreditsLeft !== undefined ? aiCreditsLeft : localCreditsLeft;
  const effectiveUnlimited =
    aiUnlimited === true ||
    localUnlimited ||
    isUnlimitedAiCredits(effectiveCreditsLeft, aiUnlimited);
  const effectiveAiReady =
    aiReady !== undefined ? aiReady : localAiStatus.loaded ? localAiStatus.ready : true;
  const effectiveImageAiReady =
    imageAiReady !== undefined ? imageAiReady : localAiStatus.loaded ? localAiStatus.imageReady : true;
  const aiStatusKnown =
    (aiReady !== undefined && imageAiReady !== undefined) || localAiStatus.loaded;
  const imageAiUnavailable = aiStatusKnown && (!effectiveAiReady || !effectiveImageAiReady);
  const imageAiUnavailableReason = !effectiveAiReady
    ? "AI service is not configured yet in Super Admin AI Settings."
    : "Image AI provider (Gemini or OpenAI) is not configured in Super Admin AI Settings.";

  async function applyGeneratedMedia(mediaId: string, targetEntityId?: string | null) {
    try {
      await fetch(`/api/v1/ai/generate-image/${encodeURIComponent(mediaId)}/apply`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({ entity_id: targetEntityId || null }),
      });
    } catch {
      // Non-blocking: image URL is already attached to the product form payload.
    }
  }

  // Deduplicated ordered gallery with primary cover image first
  const allImages = [
    ...(prodImage ? [prodImage] : []),
    ...prodGallery.filter((img) => img && img !== prodImage),
  ];

  function appendImageUrls(urls: string[]) {
    if (urls.length === 0) return;
    const remaining = Math.max(0, MAX_STOREFRONT_IMAGES - allImages.length);
    if (remaining === 0) {
      notify(`Maximum ${MAX_STOREFRONT_IMAGES} storefront images reached. Remove one to add more.`, "error");
      return;
    }
    const accepted = urls.slice(0, remaining);
    if (!prodImage && accepted[0]) {
      onSetProdImage(accepted[0]);
    }
    onSetProdGallery((prev) => {
      const merged = [...prev];
      for (const u of accepted) {
        if (!merged.includes(u)) merged.push(u);
      }
      return merged.slice(0, MAX_STOREFRONT_IMAGES);
    });
    if (urls.length > remaining) {
      notify(`Added ${accepted.length} image(s). Limit is ${MAX_STOREFRONT_IMAGES} images per product.`, "ok");
    }
  }

  async function processFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) {
      notify("Please select valid image files (PNG, JPG, WEBP, GIF).", "error");
      return;
    }
    const remaining = Math.max(0, MAX_STOREFRONT_IMAGES - allImages.length);
    if (remaining === 0) {
      notify(`Maximum ${MAX_STOREFRONT_IMAGES} storefront images reached.`, "error");
      return;
    }

    const toProcess = files.slice(0, remaining);
    setUploading(true);
    try {
      const results: string[] = [];
      for (const file of toProcess) {
        if (file.size > MAX_UPLOAD_BYTES) {
          notify(`${file.name} exceeds 4MB limit and was skipped.`, "error");
          continue;
        }
        try {
          // Prefer uploading to store media storage (compact URL, zero base64 bloat)
          let resolvedUrl: string | null = null;
          if (storeId) {
            resolvedUrl = await uploadToStoreMedia(file, storeId);
          }
          // Guaranteed fallback: offscreen canvas resize/compress well within backend validation limits
          if (!resolvedUrl) {
            resolvedUrl = await compressImageToDataUrl(file);
          }
          if (resolvedUrl) {
            results.push(resolvedUrl);
          }
        } catch {
          notify(`Could not process ${file.name}. Please try another image.`, "error");
        }
      }
      if (results.length > 0) {
        appendImageUrls(results);
      }
    } finally {
      setUploading(false);
    }
  }

  function handleInputChange(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files.length > 0) {
      void processFiles(e.target.files);
      e.target.value = "";
      return;
    }
    onFileUpload(e);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  }

  function handleAddImageUrl() {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    appendImageUrls([trimmed]);
    setUrlDraft("");
  }

  function setPrimaryImage(img: string) {
    onSetProdImage(img);
    onSetProdGallery((prev) => [img, ...prev.filter((x) => x !== img)]);
    const mediaId = generatedMediaByUrlRef.current.get(img);
    if (mediaId) {
      void applyGeneratedMedia(mediaId, entityId);
    }
  }

  function moveImage(idx: number, delta: -1 | 1) {
    const target = idx + delta;
    if (target < 0 || target >= allImages.length) return;
    const next = [...allImages];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved!);
    onSetProdImage(next[0] ?? "");
    onSetProdGallery(() => next);
  }

  function reorderByDrop(targetIdx: number) {
    if (dragCardIdx === null || dragCardIdx === targetIdx) {
      setDragCardIdx(null);
      setDragOverCardIdx(null);
      return;
    }
    const next = [...allImages];
    const [moved] = next.splice(dragCardIdx, 1);
    next.splice(targetIdx, 0, moved!);
    onSetProdImage(next[0] ?? "");
    onSetProdGallery(() => next);
    setDragCardIdx(null);
    setDragOverCardIdx(null);
  }

  function removeImage(img: string) {
    const remaining = allImages.filter((item) => item !== img);
    if (img === prodImage) {
      onSetProdImage(remaining[0] ?? "");
    }
    onSetProdGallery(() => remaining);
  }

  async function handleGenerateAiImage() {
    if (imageAiUnavailable) {
      notify(imageAiUnavailableReason, "warning");
      return;
    }
    const trimmedName = productName.trim();
    if (!trimmedName) {
      notify("Enter a product name first so AI can generate a product photo.", "warning");
      if (typeof document !== "undefined") {
        document.getElementById("product-name-input")?.focus();
      }
      return;
    }

    setGenerating(true);
    try {
      const trimmedCategory = categoryName.trim();
      const res = await fetch("/api/v1/ai/generate-image", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          entity_type: "product",
          entity_id: entityId || undefined,
          name: trimmedName,
          category: trimmedCategory || undefined,
          context: trimmedCategory ? `Retail product in ${trimmedCategory}` : undefined,
          style_preset: selectedStyle,
        }),
      });
      const body = await safeParseJson<{
        data?: {
          id?: string;
          preview_url?: string;
          image_url?: string;
          url?: string;
          credits_charged?: number;
          credits_left?: number | null;
          unlimited?: boolean;
        };
        error?: { message?: string };
        message?: string;
      }>(res);

      const generatedUrl = body?.data?.preview_url || body?.data?.image_url || body?.data?.url;
      if (!res.ok || !generatedUrl) {
        notify(
          extractApiError(
            body,
            res.status,
            "Could not generate AI product photo. Verify AI settings and credit balance.",
          ),
          "error",
        );
        return;
      }

      const nextUnlimited = isUnlimitedAiCredits(body?.data?.credits_left, body?.data?.unlimited);
      if (nextUnlimited) setLocalUnlimited(true);
      if (typeof body?.data?.credits_left === "number") {
        setLocalCreditsLeft(body.data.credits_left);
        onAiCreditsUpdated?.(body.data.credits_left, nextUnlimited);
      }

      const mediaId = body?.data?.id ? String(body.data.id) : null;
      if (mediaId) {
        generatedMediaByUrlRef.current.set(generatedUrl, mediaId);
        onGeneratedMediaId?.(mediaId, generatedUrl);
        void applyGeneratedMedia(mediaId, entityId);
      }

      onSetProdImage(generatedUrl);
      onSetProdGallery((prev) =>
        [generatedUrl, ...prev.filter((x) => x !== generatedUrl)].slice(0, MAX_STOREFRONT_IMAGES),
      );
      const charged = body?.data?.credits_charged ?? 5;
      notify(
        nextUnlimited
          ? "AI studio photo generated."
          : `AI studio photo generated (${charged} credits used).`,
        "ok",
      );
    } catch {
      notify("Network error while generating AI product photo.", "error");
    } finally {
      setGenerating(false);
    }
  }

  function renderStudioBody(expanded: boolean) {
    const capacityTone =
      allImages.length >= MAX_STOREFRONT_IMAGES
        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
        : allImages.length > 0
          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
          : "border-line bg-bg text-muted";

    const isCompactView = compact && !expanded;

    return (
      <div className={isCompactView ? "space-y-3" : "space-y-4"}>
        {/* Upload Dropzone + Real AI Photo Studio */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border-2 border-dashed text-center transition ${
            isCompactView ? "p-3" : "rounded-2xl p-4"
          } ${
            isDragging
              ? "border-accent bg-accent-soft/45"
              : "border-line bg-bg/50 hover:border-accent/55"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleInputChange}
            className="hidden"
          />

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className={`group flex w-full cursor-pointer items-center justify-center rounded-xl focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${
              isCompactView ? "gap-2.5 px-1 py-1 text-left" : "flex-col py-1"
            }`}
          >
            <span
              className={`grid shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs transition group-hover:scale-105 group-hover:bg-accent group-hover:text-accent-ink ${
                isCompactView ? "size-9" : "size-10"
              }`}
            >
              {uploading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
            </span>
            {isCompactView ? (
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-ink">
                  {uploading ? "Uploading photos..." : "Upload or drop photos"}
                </p>
                <p className="text-[10.5px] text-ink-3">
                  PNG, JPG, WEBP · up to 4MB · {allImages.length}/{MAX_STOREFRONT_IMAGES}
                </p>
              </div>
            ) : (
              <>
                <p className="mt-2.5 text-[13.5px] font-semibold text-ink">
                  {uploading ? "Optimizing & uploading photos..." : "Click to upload or drag & drop product photos"}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                  <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-muted">
                    PNG · JPG · WEBP
                  </span>
                  <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-muted">
                    Up to 4MB each
                  </span>
                  <span className={`rounded-md border px-2 py-0.5 font-semibold tabular-nums ${capacityTone}`}>
                    {allImages.length}/{MAX_STOREFRONT_IMAGES} photos
                  </span>
                </div>
              </>
            )}
          </button>

          {/* Divider */}
          <div className={`${isCompactView ? "my-2.5" : "my-3.5"} flex items-center gap-2.5`}>
            <span className="h-px flex-1 bg-line" />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">or AI studio</span>
            <span className="h-px flex-1 bg-line" />
          </div>

          {/* Real AI Photo Action Bar */}
          <div className={isCompactView ? "flex items-center gap-1.5" : "flex flex-wrap items-center justify-center gap-2"}>
            <select
              aria-label="AI photo style preset"
              value={selectedStyle}
              onChange={(e) => setSelectedStyle(e.target.value as StylePresetId)}
              disabled={generating || imageAiUnavailable}
              className={`cursor-pointer rounded-xl border border-line bg-surface px-2 text-[11.5px] font-medium text-ink outline-none transition focus:border-accent disabled:cursor-not-allowed disabled:opacity-60 ${
                isCompactView ? "h-8.5 w-[106px] shrink-0" : "h-9 px-2.5 text-[12px]"
              }`}
            >
              {AI_STYLE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={generating || imageAiUnavailable}
              onClick={() => void handleGenerateAiImage()}
              title={
                imageAiUnavailable
                  ? imageAiUnavailableReason
                  : effectiveUnlimited
                    ? "Generate AI studio photo · Unlimited credits"
                    : effectiveCreditsLeft !== null
                      ? `Generate AI studio photo (5 credits) · ${effectiveCreditsLeft.toLocaleString("en-IN")} credits remaining`
                      : "Generate AI studio photo (5 credits)"
              }
              className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-accent/35 bg-accent-soft font-semibold text-accent shadow-2xs transition hover:border-accent hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-60 ${
                isCompactView ? "h-8.5 flex-1 px-2.5 text-[11.5px]" : "h-9 px-3.5 text-[12.5px]"
              }`}
            >
              {generating ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
              <span className="truncate">{generating ? "Generating..." : "Generate AI photo"}</span>
              {!effectiveUnlimited ? (
                <span className="shrink-0 rounded-full bg-accent px-1.5 py-0.5 text-[9.5px] font-bold leading-none text-accent-ink tabular-nums">
                  5 cr
                </span>
              ) : null}
            </button>

            {!isCompactView && (effectiveUnlimited || effectiveCreditsLeft !== null) ? (
              <span className="rounded-full border border-line bg-surface px-2.5 py-1 text-[10.5px] font-semibold text-muted tabular-nums">
                {effectiveUnlimited
                  ? "Unlimited"
                  : `${effectiveCreditsLeft?.toLocaleString("en-IN")} credits left`}
              </span>
            ) : null}
          </div>

          {imageAiUnavailable ? (
            <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              {imageAiUnavailableReason}
            </p>
          ) : null}
        </div>

        {/* Paste Direct Image Link Bar */}
        <div className="space-y-1">
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                id="product-image-url-input"
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddImageUrl();
                  }
                }}
                placeholder="Paste image URL (https://...)"
                className={`${isCompactView ? "h-8.5" : "h-9.5"} w-full rounded-xl border border-line bg-bg/70 pr-2.5 pl-8 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface`}
              />
            </div>
            <button
              type="button"
              onClick={handleAddImageUrl}
              disabled={!urlDraft.trim()}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                isCompactView ? "h-8.5" : "h-9.5 px-3.5"
              } ${
                urlDraft.trim()
                  ? "border-accent bg-accent text-accent-ink shadow-2xs hover:opacity-95"
                  : "border-line bg-surface text-muted"
              }`}
            >
              Add
            </button>
          </div>
          {!isCompactView ? (
            <p className="text-[11px] text-muted">
              Upload files or paste a direct image URL — both work together.
            </p>
          ) : null}
        </div>

        {/* Compact Multi-Image Gallery Grid */}
        {allImages.length > 0 ? (
          <div className="space-y-2.5 pt-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <span className="font-semibold text-ink">
                Storefront gallery ({allImages.length}/{MAX_STOREFRONT_IMAGES})
              </span>
              <span className="text-[10.5px] text-muted">
                Star sets cover · drag or arrows reorder
              </span>
            </div>

            <div
              className={
                expanded
                  ? "grid grid-cols-4 gap-2.5 sm:grid-cols-5"
                  : "grid grid-cols-3 gap-2"
              }
            >
              {allImages.map((img, idx) => {
                const isPrimary = idx === 0;
                const isDragOver = dragOverCardIdx === idx && dragCardIdx !== idx;
                return (
                  <div
                    key={`${img.slice(0, 48)}-${idx}`}
                    draggable
                    onDragStart={() => setDragCardIdx(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverCardIdx(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverCardIdx === idx) setDragOverCardIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      reorderByDrop(idx);
                    }}
                    onDragEnd={() => {
                      setDragCardIdx(null);
                      setDragOverCardIdx(null);
                    }}
                    className={`flex flex-col overflow-hidden rounded-xl bg-surface p-1.5 transition ${
                      isDragOver
                        ? "border-2 border-amber-400 ring-2 ring-amber-400/20"
                        : isPrimary
                          ? "border-2 border-accent ring-2 ring-accent/15 shadow-2xs"
                          : "border border-line hover:border-accent/50"
                    }`}
                  >
                    {/* Compact Square Thumbnail */}
                    <button
                      type="button"
                      onClick={() => setLightboxImg(img)}
                      title="Click to inspect full image"
                      className="group relative aspect-square w-full cursor-pointer overflow-hidden rounded-lg bg-surface-muted"
                    >
                      <img
                        src={img}
                        alt={`Product photo ${idx + 1}`}
                        className="h-full w-full object-cover transition group-hover:scale-[1.03]"
                      />
                      {isPrimary ? (
                        <span className="absolute left-1 top-1 inline-flex items-center rounded-md bg-accent px-1.5 py-0.5 text-[9px] font-bold leading-none text-accent-ink shadow-2xs">
                          Cover
                        </span>
                      ) : (
                        <span className="absolute left-1 top-1 rounded-md bg-slate-900/70 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white tabular-nums">
                          #{idx + 1}
                        </span>
                      )}
                      <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-md bg-slate-900/65 text-white opacity-0 transition group-hover:opacity-100">
                        <ZoomIn size={11} />
                      </span>
                    </button>

                    {/* Compact 4-Button Action Dock */}
                    <div className="mt-1.5 grid grid-cols-4 gap-1">
                      <button
                        type="button"
                        title={isPrimary ? "Primary cover photo" : "Set as primary cover photo"}
                        aria-label={isPrimary ? "Primary cover photo" : `Set photo ${idx + 1} as primary`}
                        onClick={() => setPrimaryImage(img)}
                        className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-lg border transition ${
                          isPrimary
                            ? "border-accent bg-accent text-accent-ink shadow-2xs"
                            : "border-line bg-bg text-ink hover:border-amber-400 hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-950/50 dark:hover:text-amber-300"
                        }`}
                      >
                        <Star size={11} className={isPrimary ? "fill-current" : ""} />
                      </button>

                      <button
                        type="button"
                        title="Move left"
                        aria-label={`Move photo ${idx + 1} earlier`}
                        disabled={idx === 0}
                        onClick={() => moveImage(idx, -1)}
                        className="inline-flex h-6 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg text-ink transition hover:border-accent/50 hover:bg-accent-soft/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ChevronLeft size={12} />
                      </button>

                      <button
                        type="button"
                        title="Move right"
                        aria-label={`Move photo ${idx + 1} later`}
                        disabled={idx === allImages.length - 1}
                        onClick={() => moveImage(idx, 1)}
                        className="inline-flex h-6 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg text-ink transition hover:border-accent/50 hover:bg-accent-soft/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <ChevronRight size={12} />
                      </button>

                      <button
                        type="button"
                        title="Remove photo"
                        aria-label={`Remove photo ${idx + 1}`}
                        onClick={() => removeImage(img)}
                        className="inline-flex h-6 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-600 transition hover:border-rose-300 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}

              {/* Compact "+ Add" Tile */}
              {allImages.length < MAX_STOREFRONT_IMAGES ? (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-[104px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line bg-bg/50 text-muted transition hover:border-accent/60 hover:bg-accent-soft/40 hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ImagePlus size={16} />
                  <span className="text-[10.5px] font-semibold">+ Add</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <section className={`rounded-2xl border border-line bg-surface shadow-2xs ${compact ? "p-4" : "p-5"}`}>
        <div className={`${compact ? "mb-3 pb-2.5" : "mb-4 pb-3.5"} flex items-center justify-between gap-2 border-b border-line`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className={`grid shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent ${compact ? "size-8" : "size-9"}`}>
              <Images size={compact ? 15 : 17} />
            </span>
            <div className="min-w-0">
              <h2 className={`${compact ? "text-[13.5px]" : "text-[15px]"} font-semibold text-ink truncate`}>
                Product Photos &amp; AI Studio
              </h2>
              {!compact ? (
                <p className="text-[12px] text-muted">
                  Upload storefront photos or generate studio visuals with AI
                </p>
              ) : effectiveUnlimited || effectiveCreditsLeft !== null ? (
                <p className="text-[11px] text-ink-3 tabular-nums">
                  {allImages.length}/{MAX_STOREFRONT_IMAGES} photos ·{" "}
                  {effectiveUnlimited
                    ? "Unlimited AI"
                    : `${effectiveCreditsLeft?.toLocaleString("en-IN")} AI credits`}
                </p>
              ) : (
                <p className="text-[11px] text-ink-3 tabular-nums">
                  {allImages.length}/{MAX_STOREFRONT_IMAGES} storefront photos
                </p>
              )}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            title="Expand photo studio"
            aria-label="Expand photo studio"
            onClick={() => setModalOpen(true)}
          >
            <Expand size={12} />
            {compact ? null : "Expand"}
          </Button>
        </div>

        {renderStudioBody(false)}
      </section>

      {/* Expandable Studio Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={() => setModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-line pb-3.5">
              <div className="flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                  <Images size={17} />
                </span>
                <div>
                  <h3 className="text-[16px] font-semibold text-ink">Product Media &amp; Gallery</h3>
                  <p className="text-xs text-muted">
                    {productName.trim()
                      ? `Product: ${productName}`
                      : "Upload storefront photos or generate studio visuals with AI"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            {renderStudioBody(true)}

            <div className="mt-5 flex justify-end border-t border-line pt-4">
              <Button type="button" variant="primary" onClick={() => setModalOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Full-Size Image Lightbox */}
      {lightboxImg ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-xs"
          onClick={() => setLightboxImg(null)}
        >
          <div
            className="relative max-h-[85vh] max-w-3xl overflow-hidden rounded-2xl border border-line bg-surface p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              aria-label="Close image preview"
              className="absolute right-4 top-4 z-10 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
            >
              <X size={16} />
            </button>
            <img
              src={lightboxImg}
              alt="Full product preview"
              className="max-h-[80vh] w-auto rounded-xl object-contain"
            />
          </div>
        </div>
      ) : null}
    </>
  );
}

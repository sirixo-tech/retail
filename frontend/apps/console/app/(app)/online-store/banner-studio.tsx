"use client";

import { DatePicker, notify } from "@selfx/ui";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  Loader2,
  Palette,
  Pencil,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export type BannerTextPosition =
  | "top_left"
  | "center_left"
  | "bottom_left"
  | "center"
  | "bottom_center"
  | "bottom_right";

export type BannerHeightOption = "compact" | "medium" | "tall";

export interface BannerStudioItem {
  id: string;
  badge?: string;
  title: string;
  subtitle: string;
  ctaLabel?: string;
  ctaHref?: string;
  ctaStyle?: "solid" | "outline" | "pill_light" | "pill_dark";
  placement: "home_top" | "home_mid" | "category_header" | "popup";
  animation?: "none" | "fade_up" | "slide_left" | "zoom_in" | "ken_burns";
  align?: "left" | "center" | "right";
  textPosition?: BannerTextPosition;
  overlayOpacity?: number;
  bgType?: "image" | "color";
  bgColor?: string;
  bgGradient?: string;
  textColor?: string;
  imageUrl?: string;
  startsAt?: string;
  endsAt?: string;
  enabled: boolean;
}

export type BannerDisplayMode = "carousel" | "static";
export type BannerStaticLayout = "single" | "grid_2" | "bento";

export interface BannerDisplayConfig {
  showBanners: boolean;
  bannerLayout: BannerDisplayMode;
  bannerStaticLayout: BannerStaticLayout;
  bannerScrollCount: number;
  bannerAutoPlaySeconds: number;
  bannerHeight?: BannerHeightOption;
  bannerAutoPlay?: boolean;
  bannerShowArrows?: boolean;
  bannerShowDots?: boolean;
}

interface BannerSwatch {
  id: string;
  label: string;
  bgColor: string;
  bgGradient: string;
  textColor: string;
}

const DESIGNER_SWATCHES: BannerSwatch[] = [
  {
    id: "sunset-orange",
    label: "Sunset Orange",
    bgColor: "#ea580c",
    bgGradient: "linear-gradient(135deg, #f97316 0%, #ea580c 55%, #c2410c 100%)",
    textColor: "#ffffff",
  },
  {
    id: "royal-violet",
    label: "Royal Violet",
    bgColor: "#6d28d9",
    bgGradient: "linear-gradient(135deg, #7c3aed 0%, #6d28d9 55%, #4c1d95 100%)",
    textColor: "#ffffff",
  },
  {
    id: "fresh-emerald",
    label: "Fresh Emerald",
    bgColor: "#059669",
    bgGradient: "linear-gradient(135deg, #10b981 0%, #059669 55%, #047857 100%)",
    textColor: "#ffffff",
  },
  {
    id: "midnight-navy",
    label: "Midnight Navy",
    bgColor: "#0f172a",
    bgGradient: "linear-gradient(135deg, #1e293b 0%, #0f172a 60%, #1e1b4b 100%)",
    textColor: "#ffffff",
  },
  {
    id: "ruby-rose",
    label: "Ruby Rose",
    bgColor: "#e11d48",
    bgGradient: "linear-gradient(135deg, #f43f5e 0%, #e11d48 55%, #9f1239 100%)",
    textColor: "#ffffff",
  },
  {
    id: "warm-amber",
    label: "Warm Amber",
    bgColor: "#d97706",
    bgGradient: "linear-gradient(135deg, #fbbf24 0%, #f59e0b 55%, #d97706 100%)",
    textColor: "#0f172a",
  },
  {
    id: "ocean-sky",
    label: "Ocean Sky",
    bgColor: "#0284c7",
    bgGradient: "linear-gradient(135deg, #38bdf8 0%, #0284c7 55%, #0369a1 100%)",
    textColor: "#ffffff",
  },
  {
    id: "charcoal-slate",
    label: "Charcoal Slate",
    bgColor: "#334155",
    bgGradient: "linear-gradient(135deg, #475569 0%, #334155 55%, #1e293b 100%)",
    textColor: "#ffffff",
  },
];

const PLACEMENT_OPTIONS: { id: BannerStudioItem["placement"]; label: string }[] = [
  { id: "home_top", label: "Hero Top" },
  { id: "home_mid", label: "Mid Page" },
  { id: "category_header", label: "Category Header" },
  { id: "popup", label: "Popup" },
];

const TEXT_POSITION_OPTIONS: { id: BannerTextPosition; label: string }[] = [
  { id: "bottom_left", label: "Bottom left" },
  { id: "center_left", label: "Center left" },
  { id: "top_left", label: "Top left" },
  { id: "center", label: "Center" },
  { id: "bottom_center", label: "Bottom center" },
  { id: "bottom_right", label: "Bottom right" },
];

const HEIGHT_OPTIONS: { id: BannerHeightOption; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "medium", label: "Medium" },
  { id: "tall", label: "Tall" },
];

const DURATION_OPTIONS = [3, 5, 8, 10];

const STATIC_LAYOUT_OPTIONS: { id: BannerStaticLayout; label: string }[] = [
  { id: "single", label: "Single Hero" },
  { id: "grid_2", label: "2-Column Grid" },
  { id: "bento", label: "Bento Grid" },
];

const DEFAULT_BANNER_DISPLAY_CONFIG: Required<BannerDisplayConfig> = {
  showBanners: false,
  bannerLayout: "carousel",
  bannerStaticLayout: "bento",
  bannerScrollCount: 1,
  bannerAutoPlaySeconds: 5,
  bannerHeight: "medium",
  bannerAutoPlay: true,
  bannerShowArrows: true,
  bannerShowDots: true,
};

function normalizeDisplayConfig(cfg?: Partial<BannerDisplayConfig> | null): Required<BannerDisplayConfig> {
  const height: BannerHeightOption =
    cfg?.bannerHeight === "compact" || cfg?.bannerHeight === "tall" || cfg?.bannerHeight === "medium"
      ? cfg.bannerHeight
      : DEFAULT_BANNER_DISPLAY_CONFIG.bannerHeight;

  return {
    showBanners: Boolean(cfg?.showBanners),
    bannerLayout: cfg?.bannerLayout === "static" ? "static" : "carousel",
    bannerStaticLayout:
      cfg?.bannerStaticLayout === "single" ||
      cfg?.bannerStaticLayout === "grid_2" ||
      cfg?.bannerStaticLayout === "bento"
        ? cfg.bannerStaticLayout
        : DEFAULT_BANNER_DISPLAY_CONFIG.bannerStaticLayout,
    bannerScrollCount: Math.max(
      1,
      Math.min(3, Number(cfg?.bannerScrollCount) || DEFAULT_BANNER_DISPLAY_CONFIG.bannerScrollCount),
    ),
    bannerAutoPlaySeconds: Math.max(
      2,
      Math.min(15, Number(cfg?.bannerAutoPlaySeconds) || DEFAULT_BANNER_DISPLAY_CONFIG.bannerAutoPlaySeconds),
    ),
    bannerHeight: height,
    bannerAutoPlay: cfg?.bannerAutoPlay !== false,
    bannerShowArrows: cfg?.bannerShowArrows !== false,
    bannerShowDots: cfg?.bannerShowDots !== false,
  };
}

function positionToAlign(pos?: BannerTextPosition): "left" | "center" | "right" {
  if (pos === "center" || pos === "bottom_center") return "center";
  if (pos === "bottom_right") return "right";
  return "left";
}

function alignToPosition(align?: "left" | "center" | "right"): BannerTextPosition {
  if (align === "center") return "center";
  if (align === "right") return "bottom_right";
  return "bottom_left";
}

function normalizeBannerItem(raw: BannerStudioItem): BannerStudioItem {
  const legacy = raw as BannerStudioItem & {
    badgeText?: string;
    ctaText?: string;
    ctaLink?: string;
  };
  const imageUrl = (raw.imageUrl ?? "").trim();
  const bgType: "image" | "color" = raw.bgType === "image" || raw.bgType === "color"
    ? raw.bgType
    : imageUrl
      ? "image"
      : "color";
  const textPosition: BannerTextPosition = raw.textPosition ?? alignToPosition(raw.align);
  const align = positionToAlign(textPosition);
  const bgColor = raw.bgColor?.trim() || DESIGNER_SWATCHES[1].bgColor;
  const bgGradient =
    bgType === "color"
      ? raw.bgGradient !== undefined
        ? raw.bgGradient
        : ""
      : "";
  const textColor = raw.textColor?.trim() || "#ffffff";

  return {
    id: raw.id || `bnr_${Date.now()}`,
    badge: (raw.badge ?? legacy.badgeText ?? "").trim(),
    title: raw.title ?? "",
    subtitle: raw.subtitle ?? "",
    ctaLabel: (raw.ctaLabel ?? legacy.ctaText ?? "").trim(),
    ctaHref: (raw.ctaHref ?? legacy.ctaLink ?? "").trim(),
    ctaStyle: raw.ctaStyle || "pill_light",
    placement: raw.placement || "home_top",
    animation: raw.animation || "fade_up",
    align,
    textPosition,
    overlayOpacity:
      typeof raw.overlayOpacity === "number"
        ? Math.max(0, Math.min(80, raw.overlayOpacity))
        : 40,
    bgType,
    bgColor,
    bgGradient,
    textColor,
    imageUrl,
    startsAt: raw.startsAt ?? "",
    endsAt: raw.endsAt ?? "",
    enabled: raw.enabled !== false,
  };
}

function createEmptyDraft(mode: "image" | "color", prefillImageUrl = ""): BannerStudioItem {
  const defaultSwatch = DESIGNER_SWATCHES[0];
  return {
    id: `bnr_${Date.now()}`,
    badge: "",
    title: "",
    subtitle: "",
    ctaLabel: "Shop Now",
    ctaHref: "#catalog",
    ctaStyle: "pill_light",
    placement: "home_top",
    animation: "fade_up",
    align: "left",
    textPosition: "bottom_left",
    overlayOpacity: mode === "image" ? 40 : 0,
    bgType: mode,
    bgColor: defaultSwatch.bgColor,
    bgGradient: mode === "color" ? defaultSwatch.bgGradient : "",
    textColor: "#ffffff",
    imageUrl: prefillImageUrl,
    startsAt: "",
    endsAt: "",
    enabled: true,
  };
}

function isHexDark(hex?: string | null): boolean {
  if (!hex) return true;
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/i.test(clean)) return true;
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 145;
}

function formatShortDate(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function csrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

interface BannerStudioProps {
  storeId?: string;
  banners?: BannerStudioItem[];
  displayConfig?: Partial<BannerDisplayConfig> | null;
  saving?: boolean;
  onSaveAll?: (
    nextBanners: BannerStudioItem[],
    nextDisplay: BannerDisplayConfig,
    toastMessage?: string,
  ) => Promise<void> | void;
}

function BannerPreviewSurface({
  item,
  size = "card",
}: {
  item: BannerStudioItem;
  size?: "card" | "modal";
}) {
  const isImageMode = item.bgType === "image" && Boolean(item.imageUrl?.trim());
  const pos: BannerTextPosition = item.textPosition ?? alignToPosition(item.align);

  const verticalCls =
    pos === "top_left"
      ? "items-start"
      : pos === "center_left" || pos === "center"
        ? "items-center"
        : "items-end";

  const horizontalCls =
    pos === "center" || pos === "bottom_center"
      ? "mx-auto text-center items-center"
      : pos === "bottom_right"
        ? "ml-auto text-right items-end"
        : "text-left items-start";

  const resolvedBackground = isImageMode
    ? item.bgColor || DESIGNER_SWATCHES[3].bgColor
    : item.bgGradient?.trim() || item.bgColor || DESIGNER_SWATCHES[0].bgGradient;

  const textColor = item.textColor || "#ffffff";
  const textIsLight = !isHexDark(textColor);
  const overlayAlpha = Math.max(0, Math.min(80, item.overlayOpacity ?? 40)) / 100;

  const scrimGradient =
    pos === "top_left"
      ? `linear-gradient(180deg, rgba(10,12,18,${Math.min(0.85, overlayAlpha + 0.18).toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 58%, rgba(10,12,18,0.12) 100%)`
      : pos === "bottom_left" || pos === "bottom_center" || pos === "bottom_right"
        ? `linear-gradient(0deg, rgba(10,12,18,${Math.min(0.85, overlayAlpha + 0.18).toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 58%, rgba(10,12,18,0.12) 100%)`
        : pos === "center"
          ? `rgba(10,12,18,${overlayAlpha.toFixed(2)})`
          : `linear-gradient(90deg, rgba(10,12,18,${Math.min(0.85, overlayAlpha + 0.18).toFixed(2)}) 0%, rgba(10,12,18,${overlayAlpha.toFixed(2)}) 58%, rgba(10,12,18,0.12) 100%)`;

  return (
    <div
      style={{ background: resolvedBackground, color: textColor }}
      className={`relative flex w-full overflow-hidden rounded-xl border border-line/60 ${verticalCls} ${
        size === "modal" ? "min-h-[176px] p-5" : "min-h-[132px] p-4"
      }`}
    >
      {isImageMode ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.imageUrl}
            alt={item.title || "Promo banner preview"}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0" style={{ background: scrimGradient }} />
        </>
      ) : null}

      <div className={`relative z-10 flex max-w-[88%] flex-col ${horizontalCls}`}>
        {item.badge?.trim() ? (
          <span
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider"
            style={{
              backgroundColor: textIsLight ? "rgba(255,255,255,0.2)" : "rgba(15,23,42,0.12)",
              color: textColor,
            }}
          >
            {item.badge.trim()}
          </span>
        ) : null}

        <div
          className={`mt-1 font-bold tracking-tight leading-snug ${
            size === "modal" ? "text-[18px]" : "text-[14.5px] line-clamp-1"
          }`}
        >
          {item.title?.trim() || (size === "modal" ? "Your banner headline" : "Untitled banner")}
        </div>

        {item.subtitle?.trim() ? (
          <p
            className={`mt-0.5 opacity-90 leading-snug ${
              size === "modal" ? "text-[12px] line-clamp-2" : "text-[11px] line-clamp-1"
            }`}
          >
            {item.subtitle.trim()}
          </p>
        ) : null}

        {item.ctaLabel?.trim() ? (
          <span
            className={`mt-2.5 inline-flex items-center gap-1 rounded-full font-semibold shadow-2xs ${
              size === "modal" ? "px-3.5 py-1 text-[11.5px]" : "px-2.5 py-0.5 text-[10.5px]"
            }`}
            style={{
              backgroundColor: textIsLight ? "#ffffff" : "#0f172a",
              color: textIsLight ? "#0f172a" : "#ffffff",
            }}
          >
            <span>{item.ctaLabel.trim()}</span>
            <ArrowRight className="size-3" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  label,
  tone = "ok",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  tone?: "ok" | "accent";
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
        checked ? (tone === "ok" ? "bg-ok" : "bg-accent") : "bg-line"
      }`}
    >
      <span
        className={`inline-block size-5 transform rounded-full bg-surface shadow-xs transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export function BannerStudio({
  storeId = "",
  banners = [],
  displayConfig,
  saving = false,
  onSaveAll,
}: BannerStudioProps) {
  const safeBanners = useMemo(
    () => (Array.isArray(banners) ? banners.map(normalizeBannerItem) : []),
    [banners],
  );
  const safeDisplayConfig = useMemo(() => normalizeDisplayConfig(displayConfig), [displayConfig]);

  const [draftBanners, setDraftBanners] = useState<BannerStudioItem[]>(safeBanners);
  const [draftDisplay, setDraftDisplay] = useState<Required<BannerDisplayConfig>>(safeDisplayConfig);
  const [savedSignature, setSavedSignature] = useState<string>(() =>
    JSON.stringify({ banners: safeBanners, displayConfig: safeDisplayConfig }),
  );

  // Dropzone & upload state
  const [uploadingDropzone, setUploadingDropzone] = useState(false);
  const [uploadingModal, setUploadingModal] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const dropzoneInputRef = useRef<HTMLInputElement | null>(null);
  const modalFileInputRef = useRef<HTMLInputElement | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formBanner, setFormBanner] = useState<BannerStudioItem>(() => createEmptyDraft("color"));
  const [scheduleExpanded, setScheduleExpanded] = useState(false);

  const incomingSignature = useMemo(
    () => JSON.stringify({ banners: safeBanners, displayConfig: safeDisplayConfig }),
    [safeBanners, safeDisplayConfig],
  );
  const currentSignature = useMemo(
    () => JSON.stringify({ banners: draftBanners, displayConfig: draftDisplay }),
    [draftBanners, draftDisplay],
  );
  const isDirty = currentSignature !== savedSignature;

  useEffect(() => {
    if (!isDirty && incomingSignature !== savedSignature) {
      setDraftBanners(safeBanners);
      setDraftDisplay(safeDisplayConfig);
      setSavedSignature(incomingSignature);
    }
  }, [safeBanners, safeDisplayConfig, incomingSignature, isDirty, savedSignature]);

  // Cmd/Ctrl+S shortcut & Escape to close modal
  const commitRef = useRef<() => Promise<void>>(async () => {});
  commitRef.current = async () => {
    if (onSaveAll) {
      await onSaveAll(draftBanners, draftDisplay, "Banner settings saved & synced to storefront.");
    }
    setSavedSignature(JSON.stringify({ banners: draftBanners, displayConfig: draftDisplay }));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void commitRef.current();
      } else if (e.key === "Escape" && modalOpen && !uploadingModal) {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, uploadingModal]);

  const activeCount = useMemo(
    () => draftBanners.filter((b) => b.enabled).length,
    [draftBanners],
  );

  async function persistAll(
    nextBanners: BannerStudioItem[],
    nextDisplay: Required<BannerDisplayConfig>,
    toastMessage: string,
  ) {
    setDraftBanners(nextBanners);
    setDraftDisplay(nextDisplay);
    if (onSaveAll) {
      await onSaveAll(nextBanners, nextDisplay, toastMessage);
    }
    setSavedSignature(JSON.stringify({ banners: nextBanners, displayConfig: nextDisplay }));
  }

  async function uploadBannerFile(file: File): Promise<string | null> {
    if (!file.type.startsWith("image/")) {
      notify.error("Please select a valid image file (JPG, PNG, GIF, WebP, or AVIF).");
      return null;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify.error("Image must be 10 MB or smaller.");
      return null;
    }
    if (!storeId) {
      notify.warning("Store is still loading. Wait a moment and try uploading again.");
      return null;
    }

    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "banner");

    const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/online-store/media`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": csrfToken(),
      },
      body: fd,
    });

    const json = (await res.json().catch(() => null)) as {
      data?: { url?: string; path?: string };
      url?: string;
      error?: { message?: string };
      message?: string;
    } | null;

    const uploadedUrl = json?.data?.url || json?.url || "";
    if (!res.ok || !uploadedUrl) {
      throw new Error(json?.error?.message || json?.message || "Banner image upload failed.");
    }
    return uploadedUrl;
  }

  async function handleDropzoneUpload(file: File | null) {
    if (!file) return;
    setUploadingDropzone(true);
    try {
      const uploadedUrl = await uploadBannerFile(file);
      if (!uploadedUrl) return;
      setEditingId(null);
      setFormBanner(createEmptyDraft("image", uploadedUrl));
      setScheduleExpanded(false);
      setModalOpen(true);
      notify.success("Image uploaded. Complete banner details and click Add banner.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not upload banner image.");
    } finally {
      setUploadingDropzone(false);
      if (dropzoneInputRef.current) dropzoneInputRef.current.value = "";
    }
  }

  async function handleModalImageUpload(file: File | null) {
    if (!file) return;
    setUploadingModal(true);
    try {
      const uploadedUrl = await uploadBannerFile(file);
      if (!uploadedUrl) return;
      setFormBanner((prev) => ({
        ...prev,
        bgType: "image",
        imageUrl: uploadedUrl,
        overlayOpacity: prev.overlayOpacity && prev.overlayOpacity > 0 ? prev.overlayOpacity : 40,
      }));
      notify.success("Banner image uploaded.");
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : "Could not upload banner image.");
    } finally {
      setUploadingModal(false);
      if (modalFileInputRef.current) modalFileInputRef.current.value = "";
    }
  }

  function openAddModal(initialMode: "image" | "color" = "image") {
    setEditingId(null);
    setFormBanner(createEmptyDraft(initialMode));
    setScheduleExpanded(false);
    setModalOpen(true);
  }

  function openEditModal(item: BannerStudioItem) {
    const normalized = normalizeBannerItem(item);
    setEditingId(normalized.id);
    setFormBanner(normalized);
    setScheduleExpanded(Boolean(normalized.startsAt || normalized.endsAt));
    setModalOpen(true);
  }

  async function handleModalSubmit() {
    const isImage = formBanner.bgType === "image";
    const cleanTitle = formBanner.title.trim();
    const cleanImage = (formBanner.imageUrl ?? "").trim();

    if (isImage && !cleanImage && !cleanTitle) {
      notify.error("Upload an image or enter a banner title before saving.");
      return;
    }
    if (!isImage && !cleanTitle) {
      notify.error("Enter a title for your color banner.");
      return;
    }

    const pos: BannerTextPosition = formBanner.textPosition ?? "bottom_left";
    const prepared: BannerStudioItem = {
      ...formBanner,
      id: editingId ?? `bnr_${Date.now()}`,
      badge: (formBanner.badge ?? "").trim(),
      title: cleanTitle,
      subtitle: (formBanner.subtitle ?? "").trim(),
      ctaLabel: (formBanner.ctaLabel ?? "").trim(),
      ctaHref: (formBanner.ctaHref ?? "").trim(),
      align: positionToAlign(pos),
      textPosition: pos,
      bgType: isImage ? "image" : "color",
      imageUrl: isImage ? cleanImage : "",
      bgGradient: isImage ? "" : (formBanner.bgGradient ?? "").trim(),
      bgColor: formBanner.bgColor?.trim() || DESIGNER_SWATCHES[0].bgColor,
      textColor: formBanner.textColor?.trim() || "#ffffff",
      overlayOpacity: isImage ? Math.max(0, Math.min(80, formBanner.overlayOpacity ?? 40)) : 0,
      startsAt: (formBanner.startsAt ?? "").trim(),
      endsAt: (formBanner.endsAt ?? "").trim(),
      enabled: formBanner.enabled !== false,
    };

    const nextBanners = editingId
      ? draftBanners.map((b) => (b.id === editingId ? prepared : b))
      : [...draftBanners, prepared];

    const nextDisplay: Required<BannerDisplayConfig> =
      !editingId && prepared.enabled && !draftDisplay.showBanners
        ? { ...draftDisplay, showBanners: true }
        : draftDisplay;

    setModalOpen(false);
    await persistAll(
      nextBanners,
      nextDisplay,
      editingId ? "Promo banner updated & synced to storefront." : "Promo banner added & synced to storefront.",
    );
  }

  async function handleToggleSlide(id: string) {
    const target = draftBanners.find((b) => b.id === id);
    if (!target) return;
    const nextBanners = draftBanners.map((b) =>
      b.id === id ? { ...b, enabled: !b.enabled } : b,
    );
    await persistAll(
      nextBanners,
      draftDisplay,
      !target.enabled ? "Banner is now active on storefront." : "Banner hidden from storefront.",
    );
  }

  async function handleDeleteSlide(id: string) {
    const nextBanners = draftBanners.filter((b) => b.id !== id);
    await persistAll(nextBanners, draftDisplay, "Promo banner deleted.");
  }

  async function handleMoveSlide(fromIdx: number, toIdx: number) {
    if (toIdx < 0 || toIdx >= draftBanners.length || fromIdx === toIdx) return;
    const next = [...draftBanners];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await persistAll(next, draftDisplay, "Banner order updated.");
  }

  const durationChoices = useMemo(() => {
    const set = new Set<number>(DURATION_OPTIONS);
    set.add(draftDisplay.bannerAutoPlaySeconds);
    return Array.from(set).sort((a, b) => a - b);
  }, [draftDisplay.bannerAutoPlaySeconds]);

  return (
    <div className="space-y-5 pb-16">
      {/* ================================================================= */}
      {/* CARD 1: CAROUSEL & BANNER SETTINGS                                */}
      {/* ================================================================= */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <SlidersHorizontal className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">
                  Carousel &amp; Banner Settings
                </h2>
                {isDirty ? (
                  <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                    Unsaved changes
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Height, autoplay, layout, and controls for your storefront promo strip.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-muted/60 px-3.5 py-2">
              <span className="text-[12.5px] font-semibold text-ink">Show banners on storefront</span>
              <ToggleSwitch
                checked={draftDisplay.showBanners}
                onChange={(checked) =>
                  setDraftDisplay((prev) => ({ ...prev, showBanners: checked }))
                }
                label="Show banners on storefront"
                tone="ok"
              />
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void persistAll(
                  draftBanners,
                  draftDisplay,
                  "Banner display settings saved & synced to live storefront.",
                )
              }
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              <Save className="size-4" />
              <span>{saving ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-line">
          {/* LAYOUT SECTION */}
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-faint">
                Layout
              </span>
              <div className="inline-flex rounded-xl border border-line bg-surface-muted p-1">
                <button
                  type="button"
                  onClick={() => setDraftDisplay((prev) => ({ ...prev, bannerLayout: "carousel" }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition cursor-pointer ${
                    draftDisplay.bannerLayout === "carousel"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <Play className="size-3.5 text-accent" />
                  Carousel (Scrollable)
                </button>
                <button
                  type="button"
                  onClick={() => setDraftDisplay((prev) => ({ ...prev, bannerLayout: "static" }))}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition cursor-pointer ${
                    draftDisplay.bannerLayout === "static"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <LayoutGrid className="size-3.5 text-accent" />
                  Static Grid
                </button>
              </div>
            </div>

            {draftDisplay.bannerLayout === "carousel" ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Carousel height
                  </label>
                  <select
                    value={draftDisplay.bannerHeight}
                    onChange={(e) =>
                      setDraftDisplay((prev) => ({
                        ...prev,
                        bannerHeight: e.target.value as BannerHeightOption,
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {HEIGHT_OPTIONS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Slide duration
                  </label>
                  <select
                    value={draftDisplay.bannerAutoPlaySeconds}
                    onChange={(e) =>
                      setDraftDisplay((prev) => ({
                        ...prev,
                        bannerAutoPlaySeconds: Number(e.target.value) || 5,
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {durationChoices.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec} seconds
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Visible slides
                  </label>
                  <select
                    value={draftDisplay.bannerScrollCount}
                    onChange={(e) =>
                      setDraftDisplay((prev) => ({
                        ...prev,
                        bannerScrollCount: Number(e.target.value) || 1,
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {[1, 2, 3].map((cnt) => (
                      <option key={cnt} value={cnt}>
                        {cnt} {cnt === 1 ? "slide" : "slides"} at once
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Static layout
                  </label>
                  <select
                    value={draftDisplay.bannerStaticLayout}
                    onChange={(e) =>
                      setDraftDisplay((prev) => ({
                        ...prev,
                        bannerStaticLayout: e.target.value as BannerStaticLayout,
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {STATIC_LAYOUT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Banner height
                  </label>
                  <select
                    value={draftDisplay.bannerHeight}
                    onChange={(e) =>
                      setDraftDisplay((prev) => ({
                        ...prev,
                        bannerHeight: e.target.value as BannerHeightOption,
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {HEIGHT_OPTIONS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* PLAYBACK TOGGLES */}
          {draftDisplay.bannerLayout === "carousel" ? (
            <div className="p-5 space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-faint">
                Playback
              </div>
              <div className="divide-y divide-line rounded-xl border border-line bg-bg/50">
                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">Autoplay slides</div>
                    <div className="text-[12px] text-muted">
                      Automatically advance to the next promo banner every {draftDisplay.bannerAutoPlaySeconds} seconds.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={draftDisplay.bannerAutoPlay}
                    onChange={(checked) =>
                      setDraftDisplay((prev) => ({ ...prev, bannerAutoPlay: checked }))
                    }
                    label="Autoplay slides"
                    tone="ok"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">
                      Show previous / next arrows
                    </div>
                    <div className="text-[12px] text-muted">
                      Display left and right navigation controls on desktop carousels.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={draftDisplay.bannerShowArrows}
                    onChange={(checked) =>
                      setDraftDisplay((prev) => ({ ...prev, bannerShowArrows: checked }))
                    }
                    label="Show previous and next arrows"
                    tone="ok"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">Show dots</div>
                    <div className="text-[12px] text-muted">
                      Show slide pagination indicators below the banner strip.
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={draftDisplay.bannerShowDots}
                    onChange={(checked) =>
                      setDraftDisplay((prev) => ({ ...prev, bannerShowDots: checked }))
                    }
                    label="Show pagination dots"
                    tone="ok"
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* ================================================================= */}
      {/* CARD 2: PROMO BANNERS                                             */}
      {/* ================================================================= */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <ImageIcon className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15.5px] font-semibold tracking-tight text-ink">
                  Promo banners
                </h2>
                <span className="rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-muted tabular-nums">
                  {draftBanners.length} of 8
                </span>
                <span className="rounded-full bg-ok-soft px-2.5 py-0.5 text-[11px] font-semibold text-ok tabular-nums">
                  {activeCount} active
                </span>
              </div>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Upload photography or design gradient banners synced across every storefront theme.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openAddModal("image")}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover cursor-pointer"
          >
            <Plus className="size-4" />
            <span>Add banner</span>
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Quick Upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0] ?? null;
              if (file) void handleDropzoneUpload(file);
            }}
            onClick={() => {
              if (!uploadingDropzone) dropzoneInputRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !uploadingDropzone) {
                e.preventDefault();
                dropzoneInputRef.current?.click();
              }
            }}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-7 text-center transition cursor-pointer ${
              isDragOver
                ? "border-accent bg-accent-soft/40"
                : "border-line bg-bg/60 hover:border-accent/60 hover:bg-surface-muted/50"
            }`}
          >
            <input
              ref={dropzoneInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleDropzoneUpload(e.target.files?.[0] ?? null)}
            />
            <div className="flex size-11 items-center justify-center rounded-xl bg-surface border border-line text-accent shadow-2xs">
              {uploadingDropzone ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Upload className="size-5" />
              )}
            </div>
            <div className="mt-3 text-[13.5px] font-semibold text-ink">
              {uploadingDropzone ? "Uploading banner image..." : "Drop an image or click to upload"}
            </div>
            <div className="mt-1 text-[12px] text-muted">
              JPG, PNG, GIF, or WebP · max 10 MB
            </div>
          </div>

          {/* Empty State OR Banner Slide Cards */}
          {draftBanners.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface-muted/35 px-6 py-12 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface border border-line text-muted">
                <ImageIcon className="size-5" />
              </div>
              <h3 className="mt-3.5 text-[14.5px] font-semibold text-ink">
                No promo banners yet
              </h3>
              <p className="mx-auto mt-1 max-w-md text-[12.5px] text-muted">
                Upload an image or create a color banner to highlight offers on your storefront.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openAddModal("color")}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  <Palette className="size-3.5 text-accent" />
                  <span>Create color banner</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {draftBanners.map((banner, idx) => {
                const placementLabel =
                  PLACEMENT_OPTIONS.find((p) => p.id === banner.placement)?.label ?? banner.placement;
                const hasSchedule = Boolean(banner.startsAt || banner.endsAt);
                const isImage = banner.bgType === "image" && Boolean(banner.imageUrl);

                return (
                  <div
                    key={banner.id}
                    draggable
                    onDragStart={() => setDraggedIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggedIdx !== null) void handleMoveSlide(draggedIdx, idx);
                      setDraggedIdx(null);
                    }}
                    onDragEnd={() => setDraggedIdx(null)}
                    className={`group flex flex-col justify-between rounded-2xl border p-3.5 transition ${
                      banner.enabled
                        ? "border-line bg-surface hover:border-accent/40 shadow-2xs"
                        : "border-dashed border-line bg-surface-muted/40 opacity-80"
                    }`}
                  >
                    {/* Live Mini Preview */}
                    <div
                      onClick={() => openEditModal(banner)}
                      className="cursor-pointer"
                      title="Click to edit banner"
                    >
                      <BannerPreviewSurface item={banner} size="card" />
                    </div>

                    {/* Metadata Pills */}
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-muted">
                        <GripVertical className="size-3 cursor-grab" />
                        #{idx + 1}
                      </span>
                      <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-semibold text-ink">
                        {placementLabel}
                      </span>
                      <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
                        {isImage ? "Image" : "Color"}
                      </span>
                      {hasSchedule ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn">
                          <Calendar className="size-3" />
                          <span>
                            {banner.startsAt ? formatShortDate(banner.startsAt) : "Now"}
                            {" – "}
                            {banner.endsAt ? formatShortDate(banner.endsAt) : "Ongoing"}
                          </span>
                        </span>
                      ) : null}
                    </div>

                    {/* Controls Bar */}
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
                      <div className="flex items-center gap-2">
                        <ToggleSwitch
                          checked={banner.enabled}
                          onChange={() => void handleToggleSlide(banner.id)}
                          label={banner.enabled ? "Hide banner" : "Show banner"}
                          tone="ok"
                        />
                        <span className="text-[12px] font-semibold text-ink">
                          {banner.enabled ? "Active" : "Hidden"}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => void handleMoveSlide(idx, idx - 1)}
                          title="Move earlier"
                          aria-label="Move banner earlier"
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draftBanners.length - 1}
                          onClick={() => void handleMoveSlide(idx, idx + 1)}
                          title="Move later"
                          aria-label="Move banner later"
                          className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ArrowDown className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(banner)}
                          title="Edit banner"
                          aria-label="Edit banner"
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                        >
                          <Pencil className="size-3.5 text-accent" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSlide(banner.id)}
                          title="Delete banner"
                          aria-label="Delete banner"
                          className="inline-flex size-8 items-center justify-center rounded-lg bg-danger-soft text-danger transition hover:opacity-85 cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ================================================================= */}
      {/* ADD / EDIT BANNER MODAL                                           */}
      {/* ================================================================= */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !uploadingModal) {
              setModalOpen(false);
            }
          }}
        >
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">
                  {editingId ? "Edit banner" : "Add banner"}
                </h3>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Configure artwork, copy, link, and display position for this slide.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close banner modal"
                className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Real-Time Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-faint">
                    Live preview
                  </span>
                  <span className="text-[11px] text-muted">
                    {TEXT_POSITION_OPTIONS.find((o) => o.id === (formBanner.textPosition ?? "bottom_left"))?.label}
                  </span>
                </div>
                <BannerPreviewSurface item={formBanner} size="modal" />
              </div>

              {/* Background Mode Segmented Toggle */}
              <div className="space-y-3 rounded-xl border border-line bg-surface-muted/40 p-3.5">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1">
                  <button
                    type="button"
                    onClick={() =>
                      setFormBanner((prev) => ({
                        ...prev,
                        bgType: "image",
                        overlayOpacity: prev.overlayOpacity && prev.overlayOpacity > 0 ? prev.overlayOpacity : 40,
                        textColor: prev.textColor || "#ffffff",
                      }))
                    }
                    className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer ${
                      formBanner.bgType === "image"
                        ? "bg-accent-btn text-accent-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <ImageIcon className="size-3.5" />
                    <span>Image Banner</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFormBanner((prev) => ({
                        ...prev,
                        bgType: "color",
                        bgGradient: prev.bgGradient || DESIGNER_SWATCHES[0].bgGradient,
                        bgColor: prev.bgColor || DESIGNER_SWATCHES[0].bgColor,
                      }))
                    }
                    className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer ${
                      formBanner.bgType === "color"
                        ? "bg-accent-btn text-accent-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Palette className="size-3.5" />
                    <span>Color / Gradient Banner</span>
                  </button>
                </div>

                {formBanner.bgType === "image" ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-3.5 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition cursor-pointer ${
                          uploadingModal ? "opacity-60 pointer-events-none" : "hover:bg-accent-hover"
                        }`}
                      >
                        {uploadingModal ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Upload className="size-3.5" />
                        )}
                        <span>
                          {uploadingModal
                            ? "Uploading..."
                            : formBanner.imageUrl
                              ? "Replace image"
                              : "Upload image"}
                        </span>
                        <input
                          ref={modalFileInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleModalImageUpload(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      {formBanner.imageUrl ? (
                        <button
                          type="button"
                          onClick={() => setFormBanner((prev) => ({ ...prev, imageUrl: "" }))}
                          className="inline-flex h-9 items-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-muted hover:text-ink cursor-pointer"
                        >
                          <X className="size-3.5" />
                          <span>Remove</span>
                        </button>
                      ) : null}
                    </div>

                    <div>
                      <label className="mb-1 block text-[11.5px] font-semibold text-muted">
                        Or paste direct image URL
                      </label>
                      <input
                        type="text"
                        value={formBanner.imageUrl ?? ""}
                        onChange={(e) =>
                          setFormBanner((prev) => ({ ...prev, imageUrl: e.target.value }))
                        }
                        placeholder="https://..."
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] text-ink outline-none focus:border-accent"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between text-[12px] font-semibold text-ink">
                        <span>Overlay darkness</span>
                        <span className="font-mono text-[11.5px] text-accent">
                          {formBanner.overlayOpacity ?? 40}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={80}
                        value={formBanner.overlayOpacity ?? 40}
                        onChange={(e) =>
                          setFormBanner((prev) => ({
                            ...prev,
                            overlayOpacity: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-[var(--accent)] cursor-pointer"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-2 text-[11.5px] font-semibold text-muted">
                        Designer gradients
                      </div>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                        {DESIGNER_SWATCHES.map((swatch) => {
                          const isSelected =
                            formBanner.bgGradient === swatch.bgGradient &&
                            formBanner.bgColor === swatch.bgColor;
                          return (
                            <button
                              key={swatch.id}
                              type="button"
                              title={swatch.label}
                              aria-label={swatch.label}
                              onClick={() =>
                                setFormBanner((prev) => ({
                                  ...prev,
                                  bgColor: swatch.bgColor,
                                  bgGradient: swatch.bgGradient,
                                  textColor: swatch.textColor,
                                }))
                              }
                              style={{ background: swatch.bgGradient }}
                              className={`relative flex h-9 w-full items-center justify-center rounded-xl transition cursor-pointer ${
                                isSelected
                                  ? "ring-2 ring-accent ring-offset-2 ring-offset-surface scale-[1.03]"
                                  : "hover:scale-[1.03] border border-line/40"
                              }`}
                            >
                              {isSelected ? (
                                <Check
                                  className="size-4"
                                  style={{ color: swatch.textColor }}
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11.5px] font-semibold text-muted">
                          Custom solid color
                        </label>
                        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-1.5">
                          <input
                            type="color"
                            value={formBanner.bgColor || "#6d28d9"}
                            onChange={(e) => {
                              const picked = e.target.value;
                              setFormBanner((prev) => ({
                                ...prev,
                                bgColor: picked,
                                bgGradient: "",
                                textColor: isHexDark(picked) ? "#ffffff" : "#0f172a",
                              }));
                            }}
                            className="size-7 rounded-lg border border-line bg-transparent p-0 cursor-pointer"
                          />
                          <span className="font-mono text-[12px] font-semibold text-ink uppercase">
                            {formBanner.bgColor || "#6d28d9"}
                          </span>
                          {!formBanner.bgGradient ? (
                            <span className="ml-auto rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                              Solid
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11.5px] font-semibold text-muted">
                          Text color
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setFormBanner((prev) => ({ ...prev, textColor: "#ffffff" }))
                            }
                            className={`h-10 flex-1 rounded-xl border text-[12px] font-semibold transition cursor-pointer ${
                              (formBanner.textColor || "#ffffff").toLowerCase() === "#ffffff"
                                ? "border-accent bg-accent-soft text-accent"
                                : "border-line bg-surface text-muted hover:text-ink"
                            }`}
                          >
                            Light
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setFormBanner((prev) => ({ ...prev, textColor: "#0f172a" }))
                            }
                            className={`h-10 flex-1 rounded-xl border text-[12px] font-semibold transition cursor-pointer ${
                              (formBanner.textColor || "").toLowerCase() === "#0f172a"
                                ? "border-accent bg-accent-soft text-accent"
                                : "border-line bg-surface text-muted hover:text-ink"
                            }`}
                          >
                            Dark
                          </button>
                          <input
                            type="color"
                            title="Custom text color"
                            value={formBanner.textColor || "#ffffff"}
                            onChange={(e) =>
                              setFormBanner((prev) => ({ ...prev, textColor: e.target.value }))
                            }
                            className="h-10 w-10 shrink-0 rounded-xl border border-line bg-surface p-1 cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Copy Fields */}
              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Title
                </label>
                <input
                  type="text"
                  value={formBanner.title}
                  onChange={(e) => setFormBanner((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="Monsoon Super Sale — Up to 30% Off"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13.5px] text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Subtitle
                </label>
                <input
                  type="text"
                  value={formBanner.subtitle}
                  onChange={(e) =>
                    setFormBanner((prev) => ({ ...prev, subtitle: e.target.value }))
                  }
                  placeholder="Fresh groceries & essentials delivered to your doorstep"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                  Badge <span className="font-normal text-muted">(optional)</span>
                </label>
                <input
                  type="text"
                  value={formBanner.badge ?? ""}
                  onChange={(e) => setFormBanner((prev) => ({ ...prev, badge: e.target.value }))}
                  placeholder="LIMITED OFFER"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              {/* Button Label & Link URL */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Button label
                  </label>
                  <input
                    type="text"
                    value={formBanner.ctaLabel ?? ""}
                    onChange={(e) =>
                      setFormBanner((prev) => ({ ...prev, ctaLabel: e.target.value }))
                    }
                    placeholder="Shop Now"
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Link URL
                  </label>
                  <div className="relative">
                    <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
                    <input
                      type="text"
                      value={formBanner.ctaHref ?? ""}
                      onChange={(e) =>
                        setFormBanner((prev) => ({ ...prev, ctaHref: e.target.value }))
                      }
                      placeholder="https://... or #catalog"
                      className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Optional: https://... or a storefront section like #catalog
                  </p>
                </div>
              </div>

              {/* Text Position & Placement */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Text position
                  </label>
                  <select
                    value={formBanner.textPosition ?? "bottom_left"}
                    onChange={(e) => {
                      const pos = e.target.value as BannerTextPosition;
                      setFormBanner((prev) => ({
                        ...prev,
                        textPosition: pos,
                        align: positionToAlign(pos),
                      }));
                    }}
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {TEXT_POSITION_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12.5px] font-semibold text-ink">
                    Placement
                  </label>
                  <select
                    value={formBanner.placement}
                    onChange={(e) =>
                      setFormBanner((prev) => ({
                        ...prev,
                        placement: e.target.value as BannerStudioItem["placement"],
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] font-medium text-ink outline-none focus:border-accent focus:bg-surface cursor-pointer"
                  >
                    {PLACEMENT_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Collapsible Schedule (Optional) */}
              <div className="rounded-xl border border-line bg-surface-muted/35">
                <button
                  type="button"
                  onClick={() => setScheduleExpanded((s) => !s)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                    <Calendar className="size-3.5 text-accent" />
                    <span>Schedule (optional)</span>
                    {formBanner.startsAt || formBanner.endsAt ? (
                      <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-accent">
                        Active dates set
                      </span>
                    ) : null}
                  </span>
                  {scheduleExpanded ? (
                    <ChevronUp className="size-4 text-muted" />
                  ) : (
                    <ChevronDown className="size-4 text-muted" />
                  )}
                </button>
                {scheduleExpanded ? (
                  <div className="grid grid-cols-1 gap-3 border-t border-line p-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11.5px] font-semibold text-muted">
                        Start date
                      </label>
                      <DatePicker
                        value={formBanner.startsAt ?? ""}
                        onChange={(val) => setFormBanner((prev) => ({ ...prev, startsAt: val }))}
                        placeholder="Start anytime"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-semibold text-muted">
                        End date
                      </label>
                      <DatePicker
                        value={formBanner.endsAt ?? ""}
                        onChange={(val) => setFormBanner((prev) => ({ ...prev, endsAt: val }))}
                        placeholder="No expiry"
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Bottom Toggle Row: Show on storefront */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-surface-muted/40 px-4 py-3">
                <div>
                  <div className="text-[13px] font-semibold text-ink">Show on storefront</div>
                  <div className="text-[11.5px] text-muted">
                    Display this slide to shoppers when promo banners are turned on.
                  </div>
                </div>
                <ToggleSwitch
                  checked={formBanner.enabled}
                  onChange={(checked) =>
                    setFormBanner((prev) => ({ ...prev, enabled: checked }))
                  }
                  label="Show on storefront"
                  tone="ok"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-line bg-surface-muted/35 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || uploadingModal}
                onClick={() => void handleModalSubmit()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent-btn px-5 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
              >
                <Save className="size-3.5" />
                <span>{saving ? "Saving..." : editingId ? "Save banner" : "Add banner"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

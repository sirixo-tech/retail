"use client";

import {
  AlertCircle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ShoppingBag,
  Shirt,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StorefrontProduct } from "../live-shop";

const FASHION_AVATAR_PRESETS = [
  {
    id: "model_female_1",
    name: "Elena",
    audience: "Women" as const,
    tag: "Editorial · 5'7\"",
    imageUrl: "https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_female_2",
    name: "Ananya",
    audience: "Women" as const,
    tag: "Classic · 5'6\"",
    imageUrl: "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_male_1",
    name: "Aarav",
    audience: "Man" as const,
    tag: "Tailored · 6'0\"",
    imageUrl: "https://images.unsplash.com/photo-1507679799987-c73779587ccf?w=720&auto=format&fit=crop&q=85",
  },
  {
    id: "model_male_2",
    name: "Vikram",
    audience: "Man" as const,
    tag: "Urban · 5'11\"",
    imageUrl: "https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=720&auto=format&fit=crop&q=85",
  },
];

function AiProbeOrb({
  size = "md",
  tone = "opal",
  pulse = true,
}: {
  size?: "sm" | "md" | "lg" | "xl";
  tone?: "amber" | "opal";
  pulse?: boolean;
}) {
  const dims = size === "xl" ? "h-28 w-28" : size === "lg" ? "h-16 w-16" : size === "md" ? "h-11 w-11" : "h-9 w-9";
  const isAmber = tone === "amber";
  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center ${dims}`}>
      {pulse && (
        <span
          className={`absolute inset-0 rounded-full border-2 animate-ping opacity-30 ${isAmber ? "border-[#ea580c]" : "border-[#f472b6]"}`}
          style={{ animationDuration: "2.4s" }}
        />
      )}
      <svg viewBox="0 0 100 100" className="h-full w-full animate-spin" style={{ animationDuration: "14s" }}>
        <circle cx="50" cy="50" r="44" fill={isAmber ? "#ea580c" : "#f9a8d4"} fillOpacity={isAmber ? 1 : 0.35} />
        <circle cx="50" cy="50" r="35" fill={isAmber ? "#fb923c" : "#c4b5fd"} fillOpacity={isAmber ? 0.85 : 0.42} />
        <circle cx="44" cy="42" r="22" fill={isAmber ? "#fed7aa" : "#ffffff"} fillOpacity={isAmber ? 0.55 : 0.72} />
      </svg>
    </div>
  );
}

function FourPointEmblem({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2L14.3 9.7L22 12L14.3 14.3L12 22L9.7 14.3L2 12L9.7 9.7L12 2Z" />
    </svg>
  );
}

interface TryOnStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: StorefrontProduct | null;
  storeSlug: string;
  brandPrimaryColor?: string;
  formatPrice: (paise: number) => string;
  allowCameraCapture?: boolean;
  allowPhotoUpload?: boolean;
  allowAvatarPresets?: boolean;
  onAddToCart: (productId: string, quantity: number, options?: { size?: string; color?: string }) => void;
}

export function TryOnStudioModal({
  isOpen,
  onClose,
  product,
  storeSlug,
  brandPrimaryColor = "#ea580c",
  formatPrice,
  allowCameraCapture = true,
  allowPhotoUpload = true,
  allowAvatarPresets = true,
  onAddToCart,
}: TryOnStudioModalProps) {
  const [selectedAvatarIdx, setSelectedAvatarIdx] = useState(0);
  const [userPhoto, setUserPhoto] = useState<string | null>(null);
  const [photoMode, setPhotoMode] = useState<"avatar" | "camera" | "upload">("avatar");
  const [selectedSize, setSelectedSize] = useState<string>("M");
  const [selectedColor, setSelectedColor] = useState<string>("");
  const [sliderPosition, setSliderPosition] = useState<number>(55);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [tryOnResultUrl, setTryOnResultUrl] = useState<string | null>(null);
  const [modelBadge, setModelBadge] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [addedNotice, setAddedNotice] = useState<boolean>(false);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sliderContainerRef = useRef<HTMLDivElement>(null);

  const productDetails = useMemo(() => {
    if (!product?.details) return {} as Record<string, any>;
    if (typeof product.details === "string") {
      try {
        return JSON.parse(product.details);
      } catch {
        return {};
      }
    }
    return product.details as Record<string, any>;
  }, [product]);

  const sizes = useMemo<string[]>(() => {
    if (Array.isArray(productDetails.sizes) && productDetails.sizes.length > 0) {
      return productDetails.sizes.map(String);
    }
    return ["S", "M", "L", "XL"];
  }, [productDetails]);

  const colors = useMemo<string[]>(() => {
    if (Array.isArray(productDetails.colors) && productDetails.colors.length > 0) {
      return productDetails.colors.map((c: any) => (typeof c === "string" ? c : String(c?.name || c))).filter(Boolean);
    }
    return [];
  }, [productDetails]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  useEffect(() => {
    if (sizes.length > 0 && !sizes.includes(selectedSize)) {
      setSelectedSize(sizes[0]!);
    }
    if (colors.length > 0 && (!selectedColor || !colors.includes(selectedColor))) {
      setSelectedColor(colors[0]!);
    } else if (colors.length === 0) {
      setSelectedColor("");
    }
    setTryOnResultUrl(null);
    setModelBadge("");
    setErrorMessage(null);
  }, [product, sizes, colors]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        stopCamera();
        setCameraOpen(false);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, stopCamera]);

  const openCamera = async () => {
    setCameraError(null);
    setCameraOpen(true);
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access is not supported in this browser. Upload a portrait photo instead.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 1280 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }
    } catch {
      setCameraError("Camera permission denied. Please choose Upload Photo instead.");
    }
  };

  const captureCameraFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    setUserPhoto(dataUrl);
    setPhotoMode("camera");
    setTryOnResultUrl(null);
    setErrorMessage(null);
    stopCamera();
    setCameraOpen(false);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setErrorMessage("Photo size exceeds 8MB. Please select a smaller portrait photo.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      const dataUrl = String(evt.target?.result || "");
      if (dataUrl) {
        setUserPhoto(dataUrl);
        setPhotoMode("upload");
        setTryOnResultUrl(null);
        setErrorMessage(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const activePreset = FASHION_AVATAR_PRESETS[selectedAvatarIdx] ?? FASHION_AVATAR_PRESETS[0]!;
  const activeBodyPhotoUrl =
    (photoMode === "camera" || photoMode === "upload") && userPhoto
      ? userPhoto
      : activePreset.imageUrl;

  const handleGenerateTryOn = async () => {
    if (!product) return;
    setIsGenerating(true);
    setErrorMessage(null);

    const cutoutUrl = String(productDetails.tryon_cutout_url || product.image || "");

    try {
      const res = await fetch(`/api/v1/public/stores/${encodeURIComponent(storeSlug)}/tryon/generate`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({
          garment_id: product.id,
          garment_name: product.name,
          garment_cutout_url: cutoutUrl,
          garment_category: productDetails.tryon_category || "upper_body",
          user_image: activeBodyPhotoUrl,
          user_image_url: activeBodyPhotoUrl,
          selected_size: selectedSize,
          selected_color: selectedColor || undefined,
        }),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error?.message || body?.message || "Virtual fitting engine did not return an output.");
      }

      const generatedUrl = body?.data?.output_image_url || body?.data?.result_image_url;
      if (!generatedUrl || typeof generatedUrl !== "string") {
        throw new Error("Virtual fitting engine returned no rendered image.");
      }

      setTryOnResultUrl(generatedUrl);
      setModelBadge(String(body?.data?.model || "AI Virtual Fit"));
      setSliderPosition(55);
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not complete virtual try-on. Please verify Try-On integration settings.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSliderMove = (clientX: number) => {
    if (!sliderContainerRef.current) return;
    const rect = sliderContainerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
    setSliderPosition(Math.round((x / rect.width) * 100));
  };

  if (!isOpen || !product) return null;

  const pricePaise = product.selling_price_paise || 0;
  const mrpPaise = product.mrp_paise || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/65 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-[28px] border border-stone-200 bg-[#faf7f5] text-stone-900 shadow-2xl">
        {/* Virtual Fitting Studio Header */}
        <div className="flex items-center justify-between gap-4 border-b border-stone-200/80 bg-white px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3">
            <AiProbeOrb size="md" tone="amber" pulse={isGenerating} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold tracking-tight text-stone-950">
                  Virtual Fitting Room
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-stone-900 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                  <FourPointEmblem className="h-2.5 w-2.5 text-orange-400" />
                  AI Try-On Studio
                </span>
              </div>
              <p className="text-xs text-stone-500">
                Preview silhouette, size &amp; drape on a fit model or your own body photo before adding to bag
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              setCameraOpen(false);
              onClose();
            }}
            className="grid size-9 place-items-center rounded-full border border-stone-200 bg-stone-50 text-stone-600 hover:bg-stone-100 cursor-pointer"
            aria-label="Close Virtual Fitting Room"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Studio Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="grid gap-5 lg:grid-cols-12 items-start">
            {/* LEFT (7 cols): Garment Card + Size/Color + Photo Source Controls */}
            <div className="lg:col-span-6 space-y-4">
              {/* Garment Brief Card */}
              <div className="flex items-center gap-4 rounded-[22px] border border-stone-200/80 bg-white p-4 shadow-2xs">
                <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl border border-stone-200/80 bg-[#f7f7f8]">
                  {product.image ? (
                    <img
                      src={product.image}
                      alt={product.name}
                      className="h-full w-full object-contain p-1.5"
                    />
                  ) : (
                    <span className="text-lg font-bold text-stone-400">
                      {product.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                    <span>{productDetails.fashion_category || product.category || "Apparel"}</span>
                    {productDetails.gender && (
                      <>
                        <span>·</span>
                        <span>{productDetails.gender}</span>
                      </>
                    )}
                  </div>
                  <h3 className="truncate text-sm sm:text-base font-bold text-stone-950">{product.name}</h3>
                  <div className="flex items-baseline gap-2">
                    <span className="num text-base font-bold text-stone-950">{formatPrice(pricePaise)}</span>
                    {mrpPaise > pricePaise && (
                      <span className="num text-xs text-stone-400 line-through">{formatPrice(mrpPaise)}</span>
                    )}
                  </div>
                  {(productDetails.fabric || productDetails.fit_type) && (
                    <p className="text-[11px] text-stone-500">
                      {[productDetails.fabric, productDetails.fit_type].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
              </div>

              {/* Size & Colorway Card */}
              <div className="rounded-[22px] border border-stone-200/80 bg-white p-4 shadow-2xs space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                      1. Select Fit Size
                    </span>
                    <span className="text-xs font-semibold text-stone-800">Selected: {selectedSize}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {sizes.map((sz) => {
                      const active = selectedSize === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            setSelectedSize(sz);
                            setTryOnResultUrl(null);
                          }}
                          className={`h-9 min-w-[44px] rounded-full border px-3.5 text-xs font-bold transition cursor-pointer ${
                            active
                              ? "border-stone-900 bg-stone-900 text-white shadow-xs"
                              : "border-stone-200 bg-[#faf7f5] text-stone-700 hover:border-stone-400"
                          }`}
                        >
                          {sz}
                        </button>
                      );
                    })}
                  </div>
                  {productDetails.size_guide_note && (
                    <p className="text-[11px] text-stone-500">{productDetails.size_guide_note}</p>
                  )}
                </div>

                {colors.length > 0 && (
                  <div className="space-y-2 border-t border-stone-100 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
                        Colorway
                      </span>
                      <span className="text-xs font-semibold text-stone-800">{selectedColor}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {colors.map((c) => {
                        const active = selectedColor === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              setSelectedColor(c);
                              setTryOnResultUrl(null);
                            }}
                            className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                              active
                                ? "border-[#ea580c] bg-orange-50 text-[#ea580c]"
                                : "border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                            }`}
                          >
                            {c}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Body Photo Capture / Avatar Model Selector Card */}
              <div className="rounded-[22px] border border-stone-200/80 bg-white p-4 shadow-2xs space-y-3.5">
                <span className="block text-xs font-bold uppercase tracking-wider text-stone-500">
                  2. Choose Fit Model or Click Your Picture
                </span>

                <div className="flex flex-wrap gap-2">
                  {allowCameraCapture && (
                    <button
                      type="button"
                      onClick={() => void openCamera()}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full bg-stone-900 px-4 text-xs font-semibold text-white hover:bg-stone-800 cursor-pointer"
                    >
                      <Camera className="h-4 w-4" />
                      <span>Click My Picture</span>
                    </button>
                  )}
                  {allowPhotoUpload && (
                    <>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-800 hover:bg-stone-50 cursor-pointer"
                      >
                        <Upload className="h-4 w-4" />
                        <span>Upload Full-Body Photo</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        capture="user"
                        onChange={handlePhotoUpload}
                        className="sr-only"
                      />
                    </>
                  )}
                  {userPhoto && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoMode("upload");
                        setTryOnResultUrl(null);
                      }}
                      className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold cursor-pointer ${
                        photoMode !== "avatar"
                          ? "border-[#ea580c] bg-orange-50 text-[#ea580c]"
                          : "border-stone-200 text-stone-700"
                      }`}
                    >
                      <img src={userPhoto} alt="Your photo" className="h-6 w-6 rounded-full object-cover" />
                      <span>My Photo</span>
                    </button>
                  )}
                </div>

                {allowAvatarPresets && (
                  <div>
                    <span className="mb-2 block text-[11px] font-medium text-stone-500">
                      Studio Editorial Fit Models
                    </span>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {FASHION_AVATAR_PRESETS.map((av, idx) => {
                        const selected = photoMode === "avatar" && selectedAvatarIdx === idx;
                        return (
                          <button
                            key={av.id}
                            type="button"
                            onClick={() => {
                              setPhotoMode("avatar");
                              setSelectedAvatarIdx(idx);
                              setTryOnResultUrl(null);
                              setErrorMessage(null);
                            }}
                            className={`flex flex-col items-center rounded-2xl border p-2 text-center transition cursor-pointer ${
                              selected
                                ? "border-[#ea580c] bg-orange-50/70 ring-1 ring-[#ea580c]/30"
                                : "border-stone-200 bg-[#faf7f5] hover:border-stone-300"
                            }`}
                          >
                            <img
                              src={av.imageUrl}
                              alt={av.name}
                              className="h-14 w-14 rounded-full object-cover object-top"
                            />
                            <span className="mt-1.5 text-xs font-bold text-stone-900">{av.name}</span>
                            <span className="text-[10px] text-stone-500">{av.tag}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT (6 cols): Tall Editorial 3:4 Portrait Fitting Mirror + Before/After Slider */}
            <div className="lg:col-span-6 rounded-[26px] border border-stone-200/80 bg-white p-4 sm:p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#ea580c]">
                    3. Live Body Fitting Mirror
                  </span>
                  <h3 className="text-sm font-bold text-stone-950">
                    {tryOnResultUrl ? "Drag handle to compare fit" : "Ready for AI Fitting"}
                  </h3>
                </div>
                {modelBadge && (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    {modelBadge}
                  </span>
                )}
              </div>

              <div
                ref={sliderContainerRef}
                onMouseMove={(e) => {
                  if (tryOnResultUrl && e.buttons === 1) handleSliderMove(e.clientX);
                }}
                onTouchMove={(e) => {
                  if (tryOnResultUrl && e.touches[0]) handleSliderMove(e.touches[0].clientX);
                }}
                className="relative mx-auto aspect-[3/4] w-full max-w-[360px] overflow-hidden rounded-[22px] border border-stone-200 bg-stone-100 select-none"
              >
                {/* Base / Original Photo */}
                <img
                  src={activeBodyPhotoUrl}
                  alt="Fit Subject"
                  className="h-full w-full object-cover object-top"
                />

                {/* Fitted Output Overlay with interactive comparison clip */}
                {tryOnResultUrl && (
                  <>
                    <div
                      className="absolute inset-0 overflow-hidden"
                      style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
                    >
                      <img
                        src={tryOnResultUrl}
                        alt="AI Virtual Try-On Output"
                        className="h-full w-full object-cover object-top"
                      />
                    </div>
                    {/* Vertical Split Handle */}
                    <div
                      className="absolute inset-y-0 z-10 w-0.5 bg-white shadow"
                      style={{ left: `${sliderPosition}%` }}
                    >
                      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-stone-200 bg-white text-stone-800 shadow-lg cursor-ew-resize">
                        <ChevronLeft className="h-3.5 w-3.5 -mr-1" />
                        <ChevronRight className="h-3.5 w-3.5 -ml-1" />
                      </div>
                    </div>
                    <span className="absolute left-3 top-3 rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-bold text-white">
                      Fitted
                    </span>
                    <span className="absolute right-3 top-3 rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-[10px] font-bold text-stone-800">
                      Original
                    </span>
                  </>
                )}

                {isGenerating && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-stone-950/80 text-white">
                    <AiProbeOrb size="xl" tone="opal" pulse />
                    <p className="mt-4 text-xs font-bold tracking-wide">
                      Rendering photorealistic drape for size {selectedSize}...
                    </p>
                  </div>
                )}
              </div>

              {errorMessage && (
                <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="grid gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => void handleGenerateTryOn()}
                  style={{ backgroundColor: brandPrimaryColor }}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-xs sm:text-sm font-bold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {isGenerating ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      <span>Rendering Fit...</span>
                    </>
                  ) : (
                    <>
                      <Shirt className="h-4 w-4" />
                      <span>{tryOnResultUrl ? "Regenerate Fit" : "Generate Virtual Fitting"}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onAddToCart(product.id, 1, { size: selectedSize, color: selectedColor || undefined });
                    setAddedNotice(true);
                    window.setTimeout(() => setAddedNotice(false), 1800);
                  }}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-stone-900 px-4 text-xs sm:text-sm font-bold text-white transition hover:bg-stone-800 cursor-pointer"
                >
                  {addedNotice ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-400" />
                      <span>Added Size {selectedSize}!</span>
                    </>
                  ) : (
                    <>
                      <ShoppingBag className="h-4 w-4" />
                      <span>Add Size {selectedSize} to Bag</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Camera Capture Overlay */}
      {cameraOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-950/80 p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-stone-950">Capture Full / Half-Body Photo</h3>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setCameraOpen(false);
                }}
                className="rounded-full p-1 text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {cameraError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center space-y-3">
                <p className="text-xs font-semibold text-amber-800">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => {
                    setCameraOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-stone-900 px-4 text-xs font-semibold text-white cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  <span>Upload Photo Instead</span>
                </button>
              </div>
            ) : (
              <>
                <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-stone-900">
                  <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" />
                  <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-white/50" />
                </div>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={captureCameraFrame}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-[#ea580c] px-6 text-sm font-bold text-white shadow-sm hover:bg-[#c2410c] cursor-pointer"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Capture Photo</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { formatInr } from "@selfx/types";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera,
  Check,
  CheckCircle2,
  Heart,
  Home,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Sliders,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AiProbeOrb,
  FashionCategoryArt,
  FourPointEmblem,
  HangerIcon,
} from "./components/AiProbeOrb";
import {
  AVATAR_PRESETS,
  FASHION_CATEGORIES,
  WARDROBE_FILTER_PILLS,
  type FashionBootstrapPayload,
  type FashionCartLine,
  type FashionStoreProduct,
} from "./types";

type TabMode = "home" | "search" | "wardrobe" | "cart" | "profile";

function FashionStoreContent() {
  const searchParams = useSearchParams();
  const branchIdParam = searchParams.get("branch_id") || searchParams.get("store_id") || "";
  const storeSlugParam = searchParams.get("store") || searchParams.get("slug") || "";

  const [bootstrap, setBootstrap] = useState<FashionBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<TabMode>("home");
  const [audience, setAudience] = useState<"Man" | "Women" | "Kid">("Women");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllFeatured, setShowAllFeatured] = useState(false);

  // Favorites, Wardrobe, Cart
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [wardrobe, setWardrobe] = useState<FashionStoreProduct[]>([]);
  const [wardrobeFilter, setWardrobeFilter] = useState<string>("All");
  const [cart, setCart] = useState<FashionCartLine[]>([]);

  // Reference Image 2: "Adding to wardrobe!" Animated AI Probe Sheet
  const [addingModalItem, setAddingModalItem] = useState<FashionStoreProduct | null>(null);
  const [addingPhase, setAddingPhase] = useState<"probing" | "ready">("probing");

  // Wardrobe Body Try-On & Camera Capture States (Reference Image 3 Flow)
  const [activeTryOnItem, setActiveTryOnItem] = useState<FashionStoreProduct | null>(null);
  const [tryOnSize, setTryOnSize] = useState<string>("M");
  const [photoSource, setPhotoSource] = useState<"camera" | "upload" | "avatar">("avatar");
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null);
  const [selectedAvatarIdx, setSelectedAvatarIdx] = useState<number>(0);

  // Live Camera Modal
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // AI Fitting Result States
  const [tryOnRunning, setTryOnRunning] = useState(false);
  const [tryOnError, setTryOnError] = useState<string | null>(null);
  const [tryOnResultUrl, setTryOnResultUrl] = useState<string | null>(null);
  const [tryOnCompositeOverlay, setTryOnCompositeOverlay] = useState(false);
  const [tryOnModelName, setTryOnModelName] = useState<string>("");
  const [overlayTopPct, setOverlayTopPct] = useState<number>(22);
  const [overlayWidthPct, setOverlayWidthPct] = useState<number>(58);

  // Cart & Checkout States
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [paymentMethod, setPaymentMethod] = useState<"cod">("cod");
  const [address, setAddress] = useState("");
  const [pincode, setPincode] = useState("");
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    number: string;
    total_paise: number;
    pickup_code?: string;
  } | null>(null);

  const loadStore = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (branchIdParam) qs.set("branch_id", branchIdParam);
      if (storeSlugParam) qs.set("store", storeSlugParam);
      const res = await fetch(`/api/v1/public/fashion-store/bootstrap?${qs.toString()}`, {
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data) {
        setLoadError(body?.error?.message || "Fashion Store is currently unavailable.");
        return;
      }
      const data = body.data as FashionBootstrapPayload;
      setBootstrap(data);
      setLoadError(null);
      if (
        data.fashion_store_settings?.default_audience === "Man" ||
        data.fashion_store_settings?.default_audience === "Women" ||
        data.fashion_store_settings?.default_audience === "Kid"
      ) {
        setAudience(data.fashion_store_settings.default_audience);
      }
    } catch {
      setLoadError("Unable to reach Fashion Store service.");
    } finally {
      setLoading(false);
    }
  }, [branchIdParam, storeSlugParam]);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  // Stop live webcam stream cleanly when camera modal closes or unmounts
  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopCameraStream();
  }, [stopCameraStream]);

  const openCameraCapture = useCallback(async () => {
    setCameraError(null);
    setCameraOpen(true);
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCameraError("Live camera is unavailable in this browser. Please upload a photo instead.");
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
      setCameraError("Camera permission denied or no camera found. Use 'Upload Photo' below.");
    }
  }, []);

  const snapCameraPicture = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    setCapturedPhotoUrl(dataUrl);
    setPhotoSource("camera");
    setTryOnResultUrl(null);
    stopCameraStream();
    setCameraOpen(false);
  }, [stopCameraStream]);

  const handlePhotoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setTryOnError("Photo exceeds 8MB. Please choose a smaller image.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = String(ev.target?.result || "");
      if (dataUrl) {
        setCapturedPhotoUrl(dataUrl);
        setPhotoSource("upload");
        setTryOnResultUrl(null);
        setTryOnError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  // Add item to Wardrobe with Reference Image 2 Bottom Sheet + Animated AI Probe
  const handleAddToWardrobe = useCallback((product: FashionStoreProduct) => {
    if (product.is_available === false || product.in_stock === false) return;
    setWardrobe((prev) => (prev.some((p) => p.id === product.id) ? prev : [product, ...prev]));
    setActiveTryOnItem(product);
    setTryOnSize(product.sizes?.[0] || "M");
    setTryOnResultUrl(null);
    setTryOnError(null);
    setAddingPhase("probing");
    setAddingModalItem(product);
  }, []);

  useEffect(() => {
    if (!addingModalItem || addingPhase !== "probing") return;
    const timer = window.setTimeout(() => {
      setAddingPhase("ready");
    }, 1050);
    return () => window.clearTimeout(timer);
  }, [addingModalItem, addingPhase]);

  const handleHeroTryOn = useCallback(() => {
    const products = bootstrap?.products ?? [];
    if (products.length > 0) {
      const heroProduct = products[0]!;
      handleAddToWardrobe(heroProduct);
    } else {
      setActiveTab("wardrobe");
    }
  }, [bootstrap?.products, handleAddToWardrobe]);

  const addToCart = useCallback((product: FashionStoreProduct, chosenSize?: string) => {
    if (product.is_available === false || product.in_stock === false) return;
    const size = chosenSize || product.sizes?.[0] || "M";
    setCart((prev) => {
      const idx = prev.findIndex((line) => line.product.id === product.id && line.size === size);
      if (idx >= 0) {
        return prev.map((line, i) => (i === idx ? { ...line, qty: line.qty + 1 } : line));
      }
      return [...prev, { product, size, qty: 1 }];
    });
  }, []);

  const updateCartQty = useCallback((productId: string, size: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.product.id === productId && l.size === size ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0),
    );
  }, []);

  // Run Virtual Body Try-On Inference
  const handleRunBodyTryOn = useCallback(async () => {
    if (!bootstrap || !activeTryOnItem) return;
    const activeBodyPhoto =
      (photoSource === "camera" || photoSource === "upload") && capturedPhotoUrl
        ? capturedPhotoUrl
        : AVATAR_PRESETS[selectedAvatarIdx]?.imageUrl || AVATAR_PRESETS[0]!.imageUrl;

    setTryOnRunning(true);
    setTryOnError(null);
    setTryOnResultUrl(null);

    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(bootstrap.store.slug)}/tryon/generate`,
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            branch_id: bootstrap.store.id,
            garment_id: activeTryOnItem.id,
            garment_name: activeTryOnItem.name,
            garment_cutout_url: activeTryOnItem.tryon_cutout_url || activeTryOnItem.image || "",
            garment_category: activeTryOnItem.tryon_category || "upper_body",
            user_image_url: activeBodyPhoto,
            selected_size: tryOnSize,
            selected_color: activeTryOnItem.colors?.[0] || "Default",
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data?.output_image_url) {
        setTryOnError(body?.error?.message || "Could not generate fitting preview.");
        return;
      }
      setTryOnResultUrl(String(body.data.output_image_url));
      setTryOnCompositeOverlay(Boolean(body.data.composite_overlay));
      setTryOnModelName(String(body.data.model || "Try-On AI"));
      // Position composite garment overlay sensibly by body zone
      if (activeTryOnItem.tryon_category === "lower_body") {
        setOverlayTopPct(48);
        setOverlayWidthPct(52);
      } else if (activeTryOnItem.tryon_category === "dress") {
        setOverlayTopPct(24);
        setOverlayWidthPct(58);
      } else {
        setOverlayTopPct(22);
        setOverlayWidthPct(56);
      }
    } catch {
      setTryOnError("Network error communicating with Try-On Engine.");
    } finally {
      setTryOnRunning(false);
    }
  }, [bootstrap, activeTryOnItem, photoSource, capturedPhotoUrl, selectedAvatarIdx, tryOnSize]);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bootstrap || cart.length === 0) return;
    if (!customerName.trim() || customerPhone.replace(/\D/g, "").length < 8) {
      setCheckoutError("Please enter your name and valid mobile number.");
      return;
    }
    setCheckingOut(true);
    setCheckoutError(null);
    try {
      const res = await fetch(
        `/api/v1/public/stores/${encodeURIComponent(bootstrap.store.slug)}/checkout`,
        {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            customer_name: customerName.trim(),
            customer_phone: customerPhone.trim(),
            fulfillment,
            payment_method: paymentMethod,
            address: fulfillment === "delivery" ? address.trim() : undefined,
            pincode: fulfillment === "delivery" ? pincode.trim() : undefined,
            special_instructions: cart
              .map((l) => `${l.product.name} (Size ${l.size}) × ${l.qty}`)
              .join(", "),
            lines: cart.map((l) => ({
              store_item_id: l.product.id,
              qty: l.qty,
            })),
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.data) {
        setCheckoutError(body?.error?.message || body?.message || "Order could not be placed.");
        return;
      }
      setConfirmedOrder({
        number: String(body.data.number || "ORD-FASHION"),
        total_paise: Number(body.data.total_paise || 0),
        pickup_code: body.data.pickup_code ? String(body.data.pickup_code) : undefined,
      });
      setCart([]);
    } catch {
      setCheckoutError("Connection error submitting your order.");
    } finally {
      setCheckingOut(false);
    }
  };

  const settings = bootstrap?.fashion_store_settings;
  const accentColor = settings?.accent_color || "#ea580c";
  const heroBgColor = settings?.hero_bg_color || "#f5b792";
  const surfaceBgColor = settings?.surface_bg_color || "#faf7f5";

  const filteredProducts = useMemo(() => {
    const all = bootstrap?.products ?? [];
    const q = searchQuery.trim().toLowerCase();
    return all.filter((p) => {
      if (q) {
        const hit =
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          p.fashion_category.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (
        !showAllFeatured &&
        p.gender &&
        p.gender.toLowerCase() !== "unisex" &&
        p.gender.toLowerCase() !== audience.toLowerCase()
      ) {
        return false;
      }
      if (selectedCategory !== "All") {
        const catMatch =
          p.fashion_category.toLowerCase() === selectedCategory.toLowerCase() ||
          p.category.toLowerCase().includes(selectedCategory.toLowerCase());
        if (!catMatch) return false;
      }
      return true;
    });
  }, [bootstrap?.products, searchQuery, showAllFeatured, audience, selectedCategory]);

  const displayedWardrobe = useMemo(() => {
    if (wardrobeFilter === "All") return wardrobe;
    return wardrobe.filter(
      (p) =>
        p.fashion_category.toLowerCase() === wardrobeFilter.toLowerCase() ||
        p.category.toLowerCase().includes(wardrobeFilter.toLowerCase()),
    );
  }, [wardrobe, wardrobeFilter]);

  const activeBodyPhotoUrl =
    (photoSource === "camera" || photoSource === "upload") && capturedPhotoUrl
      ? capturedPhotoUrl
      : AVATAR_PRESETS[selectedAvatarIdx]?.imageUrl || AVATAR_PRESETS[0]!.imageUrl;

  const totalCartItems = cart.reduce((acc, l) => acc + l.qty, 0);
  const totalCartPaise = cart.reduce((acc, l) => acc + l.product.selling_price_paise * l.qty, 0);

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#faf7f5] text-stone-700">
        <div className="flex flex-col items-center gap-3">
          <AiProbeOrb size="lg" tone="amber" />
          <p className="text-sm font-semibold">Opening Fashion Atelier...</p>
        </div>
      </div>
    );
  }

  if (loadError || !bootstrap || !settings) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#faf7f5] p-6 text-center">
        <div className="max-w-md rounded-3xl border border-stone-200 bg-white p-8 shadow-sm space-y-4">
          <p className="text-lg font-bold text-stone-900">Fashion Store Unavailable</p>
          <p className="text-sm text-stone-500">{loadError || "Could not load store catalog."}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadStore();
            }}
            className="inline-flex h-11 items-center gap-2 rounded-full bg-[#ea580c] px-6 text-sm font-semibold text-white"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen w-full text-stone-900 pb-32"
      style={{ backgroundColor: surfaceBgColor }}
    >
      {/* Top Floating Wardrobe Preview Bar when items are in Wardrobe (Matches Reference Image 2 Top) */}
      {addingModalItem && (
        <div className="fixed inset-x-0 top-3 z-50 mx-auto max-w-md px-4">
          <div className="rounded-[24px] bg-[#262629] p-3 text-white shadow-xl">
            <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-semibold">
              {WARDROBE_FILTER_PILLS.slice(0, 4).map((pill) => (
                <span
                  key={pill}
                  className={`rounded-full px-3 py-1 ${
                    pill === "All" ? "bg-white/20 text-white" : "text-white/70"
                  }`}
                >
                  {pill}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 4 }).map((_, idx) => {
                const slot = wardrobe[idx];
                return (
                  <div
                    key={idx}
                    className="grid h-14 place-items-center overflow-hidden rounded-xl bg-white/10 p-1"
                  >
                    {slot?.image ? (
                      <img
                        src={slot.image}
                        alt={slot.name}
                        className="h-full w-full rounded-lg object-cover"
                      />
                    ) : (
                      <HangerIcon className="h-4 w-4 text-white/40" />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 sm:px-6 sm:pt-7">
        {/* ===================================================================
            TAB 1 & 2: HOME & SEARCH (MATCHES REFERENCE IMAGE 1)
           =================================================================== */}
        {(activeTab === "home" || activeTab === "search") && (
          <div className="space-y-6">
            {/* Header Row: Serif Italic Greeting + Bold Headline + Bag Button */}
            <header className="flex items-start justify-between gap-4">
              <div>
                <p className="font-serif italic text-base sm:text-lg text-stone-600">
                  {settings.greeting || "Good Morning"}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-950">
                  {settings.headline || "Your Style, Yours"}
                </h1>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab("cart")}
                aria-label="Open Cart"
                className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border border-stone-200/90 bg-white text-stone-900 shadow-2xs transition hover:border-stone-300"
              >
                <ShoppingBag className="h-5 w-5" />
                {totalCartItems > 0 && (
                  <span
                    className="num absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold text-white"
                    style={{ backgroundColor: accentColor }}
                  >
                    {totalCartItems}
                  </span>
                )}
              </button>
            </header>

            {/* Search Input Pill + Right Animated Orange AI Probe Orb */}
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-4 h-4.5 w-4.5 -translate-y-1/2 text-stone-500" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search styles, brands..."
                  className="h-12 w-full rounded-full border border-stone-200/80 bg-white pl-11 pr-9 text-sm text-stone-900 placeholder:text-stone-400 shadow-2xs focus:border-[#ea580c] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-3.5 -translate-y-1/2 text-stone-400 hover:text-stone-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setActiveTab("wardrobe")}
                title="Open Wardrobe & AI Body Try-On"
                className="shrink-0 transition active:scale-95"
              >
                <AiProbeOrb size="md" tone="amber" />
              </button>
            </div>

            {/* Editorial Hero Card (Toggled from Fashion Store Settings) */}
            {activeTab === "home" && settings.show_hero_banner !== false && (
              <section
                className="relative overflow-hidden rounded-[28px] p-5 sm:p-8 flex items-center justify-between gap-4 shadow-xs"
                style={{ backgroundColor: heroBgColor }}
              >
                <div className="relative z-10 flex-1 space-y-2.5 text-left">
                  <span className="inline-block text-[11px] font-semibold uppercase tracking-[0.16em] text-stone-900/80">
                    {settings.hero_badge || "NEW ARRIVAL"}
                  </span>
                  <div>
                    <p className="font-serif italic text-3xl sm:text-4xl leading-none text-stone-950">
                      {settings.hero_title_line1 || "Graphite"}
                    </p>
                    <h2 className="mt-0.5 text-2xl sm:text-4xl font-bold leading-tight text-stone-950">
                      {settings.hero_title_line2 || "Trench Coat"}
                    </h2>
                  </div>
                  <p className="num text-2xl sm:text-3xl font-bold text-white">
                    {settings.hero_price_text || "₹4,990"}
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={handleHeroTryOn}
                      className="inline-flex items-center gap-2 rounded-full bg-[#18181b] px-4.5 py-2.5 text-xs sm:text-sm font-semibold text-white transition hover:bg-stone-800 active:scale-95"
                    >
                      <FourPointEmblem className="h-3.5 w-3.5 text-white" />
                      <span>Try On AI</span>
                    </button>
                  </div>
                </div>

                {settings.hero_image_url && (
                  <div className="relative h-44 w-36 sm:h-60 sm:w-52 shrink-0 overflow-hidden rounded-2xl">
                    <img
                      src={settings.hero_image_url}
                      alt={settings.hero_title_line2 || "Featured Style"}
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                )}
              </section>
            )}

            {/* Categories Header + Audience Pills (Man | Women | Kid) */}
            <section className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg sm:text-xl font-bold text-stone-950">Categories</h2>
                <div className="flex items-center gap-1.5">
                  {(["Man", "Women", "Kid"] as const).map((aud) => {
                    const active = !showAllFeatured && audience === aud;
                    return (
                      <button
                        key={aud}
                        type="button"
                        onClick={() => {
                          setShowAllFeatured(false);
                          setAudience(aud);
                        }}
                        className={`rounded-full border px-3.5 py-1 text-xs font-medium transition ${
                          active
                            ? "border-[#ea580c] bg-white font-semibold text-stone-950"
                            : "border-transparent bg-transparent text-stone-500 hover:bg-white/60"
                        }`}
                      >
                        {aud}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Horizontal Category Tile Rail */}
              <div className="flex items-start gap-3 overflow-x-auto pb-1">
                {FASHION_CATEGORIES.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(active ? "All" : cat)}
                      className="flex shrink-0 flex-col items-center gap-1.5 text-center group"
                    >
                      <div
                        className={`grid h-16 w-16 sm:h-18 sm:w-18 place-items-center rounded-2xl border bg-white transition ${
                          active
                            ? "border-[#ea580c] ring-2 ring-[#ea580c]/20"
                            : "border-stone-200/70 group-hover:border-stone-300"
                        }`}
                      >
                        <FashionCategoryArt name={cat} />
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          active ? "font-bold text-[#ea580c]" : "text-stone-700"
                        }`}
                      >
                        {cat}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Featured Fashion Products (Only Enable Fashion Mode Items) */}
            <section className="space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg sm:text-xl font-bold text-stone-950">
                  Featured Products
                  {selectedCategory !== "All" ? ` · ${selectedCategory}` : ""}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory("All");
                    setSearchQuery("");
                    setShowAllFeatured((v) => !v);
                  }}
                  className="text-xs font-semibold text-stone-700 underline underline-offset-4 hover:text-stone-950"
                >
                  {showAllFeatured ? `Filter: ${audience}` : "See All"}
                </button>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="rounded-[24px] border border-dashed border-stone-300 bg-white/80 p-10 text-center space-y-3">
                  <p className="text-sm font-semibold text-stone-700">
                    {bootstrap.products.length === 0
                      ? "No products have Enable Fashion Mode turned ON yet."
                      : `No fashion products matched "${audience}" / "${selectedCategory}".`}
                  </p>
                  {bootstrap.products.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllFeatured(true);
                        setSelectedCategory("All");
                        setSearchQuery("");
                      }}
                      className="rounded-full bg-[#18181b] px-4 py-2 text-xs font-semibold text-white"
                    >
                      Show All Fashion Items ({bootstrap.products.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-4">
                  {filteredProducts.map((product) => {
                    const liked = wishlistIds.includes(product.id);
                    const inWardrobe = wardrobe.some((w) => w.id === product.id);
                    const isOutOfStock = product.is_available === false || product.in_stock === false;
                    return (
                      <article
                        key={product.id}
                        className={`flex flex-col justify-between overflow-hidden rounded-[22px] border border-stone-200/70 bg-white p-3 shadow-2xs transition hover:shadow-md ${
                          isOutOfStock ? "opacity-75" : ""
                        }`}
                      >
                        <div>
                          {/* Clean Apparel Canvas + Heart Wishlist */}
                          <div className="relative aspect-[4/4.4] w-full overflow-hidden rounded-2xl bg-[#f7f7f8] flex items-center justify-center p-2">
                            {isOutOfStock ? (
                              <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-xs">
                                Out of Stock
                              </span>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                setWishlistIds((prev) =>
                                  prev.includes(product.id)
                                    ? prev.filter((id) => id !== product.id)
                                    : [...prev, product.id],
                                )
                              }
                              aria-label="Toggle wishlist"
                              className="absolute top-2.5 right-2.5 z-10 grid h-8 w-8 place-items-center rounded-full bg-white shadow-xs transition active:scale-90"
                            >
                              <Heart
                                className="h-4 w-4"
                                fill={liked ? accentColor : "none"}
                                stroke={liked ? accentColor : "#18181b"}
                              />
                            </button>

                            {product.image ? (
                              <img
                                src={product.image}
                                alt={product.name}
                                className={`max-h-full max-w-full rounded-xl object-contain transition-transform duration-300 hover:scale-105 ${isOutOfStock ? "grayscale" : ""}`}
                              />
                            ) : (
                              <span className="text-lg font-bold text-stone-300">
                                {product.name.slice(0, 2).toUpperCase()}
                              </span>
                            )}
                          </div>

                          <div className="mt-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                              <span className="truncate">{product.fashion_category}</span>
                              <span>{product.gender}</span>
                            </div>
                            <h3 className="line-clamp-2 text-xs sm:text-sm font-bold text-stone-900">
                              {product.name}
                            </h3>
                            <div className="flex items-baseline gap-1.5">
                              <span className="num text-sm sm:text-base font-bold text-stone-950">
                                {formatInr(product.selling_price_paise)}
                              </span>
                              {product.mrp_paise > product.selling_price_paise && (
                                <span className="num text-[11px] text-stone-400 line-through">
                                  {formatInr(product.mrp_paise)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => handleAddToWardrobe(product)}
                            className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95 ${
                              isOutOfStock
                                ? "cursor-not-allowed bg-stone-200 text-stone-500"
                                : inWardrobe
                                  ? "border border-[#ea580c] bg-orange-50 text-[#ea580c]"
                                  : "bg-[#18181b] text-white hover:bg-stone-800"
                            }`}
                          >
                            <HangerIcon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">
                              {isOutOfStock ? "Out of Stock" : inWardrobe ? "In Wardrobe" : "Add to wardrobe"}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={isOutOfStock}
                            onClick={() => addToCart(product)}
                            title={isOutOfStock ? "Out of Stock" : "Add directly to bag"}
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border border-stone-200 bg-white text-stone-800 ${
                              isOutOfStock ? "cursor-not-allowed opacity-45" : "hover:bg-stone-100"
                            }`}
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ===================================================================
            TAB 3: VIRTUAL WARDROBE + CAPTURE PHOTO + AI BODY TRY-ON (IMAGE 3)
           =================================================================== */}
        {activeTab === "wardrobe" && (
          <div className="space-y-6">
            {/* Editorial Wardrobe Top Header */}
            <header className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-stone-400">
                  Virtual Styling Studio
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-950">
                  Hello, {customerName.trim() || "Style Guest"}
                </h1>
              </div>

              <button
                type="button"
                onClick={() => void openCameraCapture()}
                className="flex items-center gap-2 rounded-full border border-stone-200 bg-white p-1 pr-3 shadow-2xs transition hover:border-[#ea580c]"
              >
                <img
                  src={activeBodyPhotoUrl}
                  alt="Your look portrait"
                  className="h-9 w-9 rounded-full object-cover"
                />
                <span className="text-xs font-semibold text-stone-700">Retake Photo</span>
              </button>
            </header>

            {/* Horizontal Filter Pills (Matches Reference Image 3 Top Bar) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {WARDROBE_FILTER_PILLS.map((pill) => {
                const active = wardrobeFilter === pill;
                return (
                  <button
                    key={pill}
                    type="button"
                    onClick={() => setWardrobeFilter(pill)}
                    className={`rounded-full px-4 py-1.5 text-xs font-semibold transition shrink-0 ${
                      active
                        ? "bg-stone-900 text-white"
                        : "bg-stone-200/70 text-stone-700 hover:bg-stone-200"
                    }`}
                  >
                    {pill}
                  </button>
                );
              })}
            </div>

            {/* Bento Studio Layout: Wardrobe Items Grid + User Photo / AI Body Try-On Stage */}
            <div className="grid gap-5 lg:grid-cols-12 items-start">
              {/* Left (6 cols): Selected Wardrobe Bento Cards (Matches Image 3 Asymmetric Card Feel) */}
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-[28px] border border-stone-200/80 bg-white p-4 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <HangerIcon className="h-4 w-4 text-[#ea580c]" />
                      <h2 className="text-sm font-bold text-stone-900">
                        Your Wardrobe ({displayedWardrobe.length})
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("home")}
                      className="text-xs font-semibold text-[#ea580c] hover:underline"
                    >
                      + Browse Apparel
                    </button>
                  </div>

                  {displayedWardrobe.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-stone-200 bg-[#faf7f5] p-8 text-center space-y-3">
                      <HangerIcon className="mx-auto h-8 w-8 text-stone-400" />
                      <p className="text-xs font-semibold text-stone-600">
                        Your wardrobe is empty. Tap &ldquo;Add to wardrobe&rdquo; on any apparel item to try it on your body.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab("home")}
                        className="rounded-full bg-[#18181b] px-4 py-2 text-xs font-semibold text-white"
                      >
                        Explore Fashion Catalog
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      {displayedWardrobe.map((item, idx) => {
                        const selected = activeTryOnItem?.id === item.id;
                        const tallCard = idx % 3 === 1 || idx % 3 === 2;
                        return (
                          <div
                            key={item.id}
                            onClick={() => {
                              setActiveTryOnItem(item);
                              setTryOnSize(item.sizes?.[0] || "M");
                              setTryOnResultUrl(null);
                            }}
                            className={`group relative cursor-pointer overflow-hidden rounded-2xl border p-3 transition ${
                              tallCard ? "aspect-[4/4.8]" : "aspect-square"
                            } flex flex-col justify-between bg-[#f7f7f8] ${
                              selected
                                ? "border-[#ea580c] ring-2 ring-[#ea580c]/30"
                                : "border-stone-200/80 hover:border-stone-300"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setWardrobe((prev) => prev.filter((p) => p.id !== item.id));
                                if (activeTryOnItem?.id === item.id) {
                                  setActiveTryOnItem(null);
                                  setTryOnResultUrl(null);
                                }
                              }}
                              aria-label="Remove from wardrobe"
                              className="absolute top-2 right-2 z-10 grid h-6 w-6 place-items-center rounded-full bg-white text-stone-500 shadow-2xs hover:text-rose-600"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>

                            <div className="flex-1 flex items-center justify-center overflow-hidden rounded-xl bg-white p-2">
                              {item.image ? (
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  className="max-h-full max-w-full object-contain"
                                />
                              ) : (
                                <span className="text-sm font-bold text-stone-300">
                                  {item.name.slice(0, 2).toUpperCase()}
                                </span>
                              )}
                            </div>

                            <div className="pt-2 flex items-center justify-between gap-1 text-left">
                              <p className="truncate text-xs font-bold text-stone-900">{item.name}</p>
                              <span className="num shrink-0 text-[11px] font-semibold text-stone-600">
                                {formatInr(item.selling_price_paise)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Click Picture / Upload Photo / Avatar Selector Controls */}
                <div className="rounded-[24px] border border-stone-200/80 bg-white p-4 shadow-2xs space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-stone-500">
                    Step 1 · Click or Upload Your Body Picture
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {settings.allow_camera_capture && (
                      <button
                        type="button"
                        onClick={() => void openCameraCapture()}
                        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#18181b] px-4 text-xs font-semibold text-white hover:bg-stone-800"
                      >
                        <Camera className="h-4 w-4" />
                        <span>Click My Picture (Camera)</span>
                      </button>
                    )}

                    {settings.allow_photo_upload && (
                      <>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex h-10 items-center gap-1.5 rounded-full border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                        >
                          <Upload className="h-4 w-4" />
                          <span>Upload Photo</span>
                        </button>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          capture="user"
                          onChange={handlePhotoFileUpload}
                          className="sr-only"
                        />
                      </>
                    )}
                  </div>

                  {settings.allow_avatar_presets && (
                    <div className="pt-1">
                      <span className="block text-[11px] font-medium text-stone-500 mb-2">
                        Or preview quickly on an AI Avatar Model:
                      </span>
                      <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                        {AVATAR_PRESETS.map((av, idx) => {
                          const selected = photoSource === "avatar" && selectedAvatarIdx === idx;
                          return (
                            <button
                              key={av.id}
                              type="button"
                              onClick={() => {
                                setPhotoSource("avatar");
                                setSelectedAvatarIdx(idx);
                                setTryOnResultUrl(null);
                              }}
                              className={`flex items-center gap-2 rounded-full border p-1 pr-3 text-left transition shrink-0 ${
                                selected
                                  ? "border-[#ea580c] bg-orange-50/70"
                                  : "border-stone-200 bg-white hover:bg-stone-50"
                              }`}
                            >
                              <img
                                src={av.imageUrl}
                                alt={av.name}
                                className="h-8 w-8 rounded-full object-cover"
                              />
                              <span className="text-xs font-semibold text-stone-800">{av.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right (6 cols): AI Body Fitting Preview Canvas + Generate CTA */}
              <div className="lg:col-span-6 rounded-[28px] border border-stone-200/80 bg-white p-4 sm:p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#ea580c]">
                      Step 2 · See Apparel On Your Body
                    </span>
                    <h3 className="text-base font-bold text-stone-950">
                      {activeTryOnItem ? activeTryOnItem.name : "Select an Apparel Item"}
                    </h3>
                  </div>
                  {tryOnModelName && (
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
                      {tryOnModelName}
                    </span>
                  )}
                </div>

                {/* Tall Body Portrait Mirror Canvas */}
                <div className="relative mx-auto aspect-[3/4] w-full max-w-[380px] overflow-hidden rounded-[24px] border border-stone-200 bg-stone-100">
                  <img
                    src={tryOnResultUrl || activeBodyPhotoUrl}
                    alt="Body Try-On Preview"
                    className="h-full w-full object-cover object-top"
                  />

                  {/* Interactive Drape Overlay when running standalone local composite */}
                  {tryOnResultUrl && tryOnCompositeOverlay && activeTryOnItem?.image && (
                    <img
                      src={activeTryOnItem.tryon_cutout_url || activeTryOnItem.image}
                      alt={activeTryOnItem.name}
                      style={{
                        top: `${overlayTopPct}%`,
                        width: `${overlayWidthPct}%`,
                      }}
                      className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-xl object-contain opacity-90 shadow-lg"
                    />
                  )}

                  {/* Animated AI Probe Scanning Sweep While Generating */}
                  {tryOnRunning && (
                    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-stone-950/55 text-white">
                      <motion.div
                        animate={{ top: ["8%", "88%", "8%"] }}
                        transition={{ repeat: Infinity, duration: 1.8, ease: "easeInOut" }}
                        className="absolute inset-x-4 h-1 rounded-full bg-[#ea580c]"
                      />
                      <AiProbeOrb size="lg" tone="opal" />
                      <p className="mt-4 text-xs font-bold tracking-wide">
                        Mapping body silhouette &amp; fitting garment...
                      </p>
                    </div>
                  )}
                </div>

                {/* Fine-tune Fit Alignment Sliders when Composite Overlay is Shown */}
                {tryOnResultUrl && tryOnCompositeOverlay && (
                  <div className="rounded-2xl border border-stone-200 bg-[#faf7f5] p-3 space-y-2 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold text-stone-700">
                      <Sliders className="h-3.5 w-3.5 text-[#ea580c]" />
                      <span>Adjust Fit Alignment on Photo</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block">
                        <span className="text-[11px] text-stone-500">Vertical Position</span>
                        <input
                          type="range"
                          min={5}
                          max={65}
                          value={overlayTopPct}
                          onChange={(e) => setOverlayTopPct(Number(e.target.value))}
                          className="w-full accent-[#ea580c]"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-stone-500">Garment Scale</span>
                        <input
                          type="range"
                          min={30}
                          max={85}
                          value={overlayWidthPct}
                          onChange={(e) => setOverlayWidthPct(Number(e.target.value))}
                          className="w-full accent-[#ea580c]"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {tryOnError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {tryOnError}
                  </div>
                )}

                {/* Size Chips & Try-On / Add to Cart CTAs */}
                {activeTryOnItem && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-stone-600">Select Fit Size:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {(activeTryOnItem.sizes?.length ? activeTryOnItem.sizes : ["S", "M", "L", "XL"]).map(
                          (sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => {
                                setTryOnSize(sz);
                                setTryOnResultUrl(null);
                              }}
                              className={`h-8 min-w-8 rounded-full border px-2.5 text-xs font-bold transition ${
                                tryOnSize === sz
                                  ? "border-[#18181b] bg-[#18181b] text-white"
                                  : "border-stone-200 bg-white text-stone-700 hover:border-stone-300"
                              }`}
                            >
                              {sz}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={tryOnRunning}
                        onClick={() => void handleRunBodyTryOn()}
                        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#ea580c] px-4 text-xs sm:text-sm font-bold text-white shadow-sm transition hover:bg-[#c2410c] disabled:opacity-50"
                      >
                        <FourPointEmblem className="h-4 w-4 text-white" />
                        <span>{tryOnRunning ? "Fitting..." : "See Apparel On Body"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          addToCart(activeTryOnItem, tryOnSize);
                          setActiveTab("cart");
                        }}
                        className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#18181b] px-4 text-xs sm:text-sm font-bold text-white transition hover:bg-stone-800"
                      >
                        <ShoppingBag className="h-4 w-4" />
                        <span>Add Outfit to Cart</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 4: SHOPPING BAG & CHECKOUT
           =================================================================== */}
        {activeTab === "cart" && (
          <div className="space-y-6">
            <header className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-stone-400">
                  {bootstrap.store.name}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold text-stone-950">Your Shopping Bag</h1>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("home")}
                className="rounded-full border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
              >
                Continue Shopping
              </button>
            </header>

            {confirmedOrder ? (
              <div className="mx-auto max-w-lg rounded-[28px] border border-emerald-200 bg-white p-8 text-center shadow-sm space-y-4">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="h-8 w-8" />
                </div>
                <h2 className="text-2xl font-bold text-stone-950">Order Confirmed!</h2>
                <p className="text-sm text-stone-600">
                  Order <strong className="font-mono text-stone-900">{confirmedOrder.number}</strong> totaling{" "}
                  <strong className="num text-stone-900">{formatInr(confirmedOrder.total_paise)}</strong> has been received.
                </p>
                {confirmedOrder.pickup_code && (
                  <div className="rounded-2xl bg-[#faf7f5] p-3 text-xs font-bold text-stone-800">
                    Counter Pickup Code: <span className="font-mono text-[#ea580c]">{confirmedOrder.pickup_code}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setConfirmedOrder(null);
                    setActiveTab("home");
                  }}
                  className="inline-flex h-11 items-center rounded-full bg-[#18181b] px-6 text-xs font-bold text-white"
                >
                  Back to Fashion Store
                </button>
              </div>
            ) : cart.length === 0 ? (
              <div className="rounded-[28px] border border-dashed border-stone-300 bg-white p-12 text-center space-y-3">
                <ShoppingBag className="mx-auto h-9 w-9 text-stone-400" />
                <p className="text-sm font-semibold text-stone-700">Your shopping bag is empty.</p>
                <button
                  type="button"
                  onClick={() => setActiveTab("home")}
                  className="rounded-full bg-[#18181b] px-5 py-2.5 text-xs font-semibold text-white"
                >
                  Browse Fashion Styles
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleCheckout(e)} className="grid gap-6 lg:grid-cols-12 items-start">
                <div className="lg:col-span-7 rounded-[24px] border border-stone-200/80 bg-white p-5 space-y-4">
                  {cart.map((line) => (
                    <div
                      key={`${line.product.id}-${line.size}`}
                      className="flex items-center justify-between gap-3 border-b border-stone-100 pb-4 last:border-b-0 last:pb-0"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[#f7f7f8] p-1">
                          {line.product.image ? (
                            <img
                              src={line.product.image}
                              alt={line.product.name}
                              className="max-h-full max-w-full object-contain"
                            />
                          ) : (
                            <span className="text-xs font-bold text-stone-400">
                              {line.product.name.slice(0, 2)}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-stone-900">{line.product.name}</p>
                          <p className="text-xs text-stone-500">
                            Size {line.size} · {formatInr(line.product.selling_price_paise)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 p-1">
                          <button
                            type="button"
                            onClick={() => updateCartQty(line.product.id, line.size, -1)}
                            className="grid h-6 w-6 place-items-center rounded-full bg-white text-stone-700"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="num min-w-5 text-center text-xs font-bold">{line.qty}</span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(line.product.id, line.size, 1)}
                            className="grid h-6 w-6 place-items-center rounded-full bg-white text-stone-700"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => updateCartQty(line.product.id, line.size, -line.qty)}
                          className="p-1.5 text-stone-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="lg:col-span-5 rounded-[24px] border border-stone-200/80 bg-white p-5 space-y-4">
                  <h2 className="text-base font-bold text-stone-950 border-b border-stone-100 pb-3">
                    Checkout Details
                  </h2>

                  <div className="grid grid-cols-2 gap-2">
                    {(["pickup", "delivery"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setFulfillment(mode);
                          setPaymentMethod("cod");
                        }}
                        className={`h-10 rounded-full border text-xs font-bold capitalize transition ${
                          fulfillment === mode
                            ? "border-[#18181b] bg-[#18181b] text-white"
                            : "border-stone-200 bg-white text-stone-700"
                        }`}
                      >
                        Store {mode}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-3 text-xs">
                    <label className="block font-semibold text-stone-700">
                      Full Name *
                      <input
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Enter your name"
                        className="mt-1 h-10 w-full rounded-xl border border-stone-200 bg-[#faf7f5] px-3 text-sm font-normal"
                      />
                    </label>
                    <label className="block font-semibold text-stone-700">
                      Mobile Number *
                      <input
                        required
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="10-digit phone number"
                        className="num mt-1 h-10 w-full rounded-xl border border-stone-200 bg-[#faf7f5] px-3 text-sm font-normal"
                      />
                    </label>
                    {fulfillment === "delivery" && (
                      <>
                        <label className="block font-semibold text-stone-700">
                          Delivery Address *
                          <input
                            required
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            placeholder="Street, Apartment, City"
                            className="mt-1 h-10 w-full rounded-xl border border-stone-200 bg-[#faf7f5] px-3 text-sm font-normal"
                          />
                        </label>
                        <label className="block font-semibold text-stone-700">
                          Pincode *
                          <input
                            required
                            value={pincode}
                            onChange={(e) => setPincode(e.target.value)}
                            placeholder="560001"
                            className="num mt-1 h-10 w-full rounded-xl border border-stone-200 bg-[#faf7f5] px-3 text-sm font-normal"
                          />
                        </label>
                      </>
                    )}
                  </div>

                  {checkoutError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                      {checkoutError}
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-stone-100 pt-3 text-base font-bold">
                    <span>Total</span>
                    <span className="num text-xl text-[#ea580c]">{formatInr(totalCartPaise)}</span>
                  </div>

                  <button
                    type="submit"
                    disabled={checkingOut}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ea580c] px-5 text-sm font-bold text-white transition hover:bg-[#c2410c] disabled:opacity-50"
                  >
                    {checkingOut ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Placing Order...</span>
                      </>
                    ) : (
                      <span>Confirm Fashion Order</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 5: PROFILE & SETTINGS PREFERENCES
           =================================================================== */}
        {activeTab === "profile" && (
          <div className="mx-auto max-w-xl space-y-5">
            <h1 className="text-2xl font-bold text-stone-950">Style Profile &amp; Preferences</h1>
            <div className="rounded-[24px] border border-stone-200/80 bg-white p-6 space-y-4">
              <div className="flex items-center gap-3">
                <img
                  src={activeBodyPhotoUrl}
                  alt="Style avatar"
                  className="h-14 w-14 rounded-full object-cover border border-stone-200"
                />
                <div>
                  <p className="text-base font-bold text-stone-900">
                    {customerName.trim() || "Fashion Guest"}
                  </p>
                  <p className="text-xs text-stone-500">
                    Try-On Mode:{" "}
                    {bootstrap.tryon_config.integration_mode === "direct_api"
                      ? "Standalone Direct Try-On API"
                      : "Try-On Software Bridge"}
                  </p>
                </div>
              </div>

              <label className="block text-xs font-semibold text-stone-700">
                Display Name in Wardrobe
                <input
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Enter your name"
                  className="mt-1 h-10 w-full rounded-xl border border-stone-200 bg-[#faf7f5] px-3 text-sm font-normal"
                />
              </label>

              <div className="flex items-center justify-between rounded-2xl bg-[#faf7f5] p-3.5 text-xs">
                <span className="font-semibold text-stone-700">Saved Wardrobe Pieces</span>
                <span className="num font-bold text-[#ea580c]">{wardrobe.length} items</span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-[#faf7f5] p-3.5 text-xs">
                <span className="font-semibold text-stone-700">Favorited Styles</span>
                <span className="num font-bold text-stone-900">{wishlistIds.length} items</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          REFERENCE IMAGE 2: "ADDING TO WARDROBE!" ANIMATED PROBE SHEET
         ===================================================================== */}
      <AnimatePresence>
        {addingModalItem && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col justify-end bg-stone-950/60"
          >
            <motion.div
              initial={{ y: 120 }}
              animate={{ y: 0 }}
              exit={{ y: 160 }}
              transition={{ type: "spring", stiffness: 260, damping: 24 }}
              className="mx-auto w-full max-w-md rounded-t-[32px] bg-white p-6 text-center shadow-2xl space-y-5"
            >
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setAddingModalItem(null)}
                  className="rounded-full p-1 text-stone-600 hover:bg-stone-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <h3 className="text-xl font-bold tracking-tight text-stone-950">
                {addingPhase === "probing" ? "Adding to wardrobe!" : "Added to wardrobe!"}
              </h3>

              <div className="flex justify-center py-2">
                <AiProbeOrb size="xl" tone="opal" pulse />
              </div>

              <p className="text-xs font-medium text-stone-500">
                {addingPhase === "probing"
                  ? `Preparing ${addingModalItem.name} garment mesh for virtual fitting...`
                  : `${addingModalItem.name} is ready. Click your picture next to see it on your body.`}
              </p>

              <div className="space-y-2.5 pt-1">
                {addingPhase === "ready" && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddingModalItem(null);
                      setActiveTab("wardrobe");
                    }}
                    className="h-12 w-full rounded-full bg-[#18181b] text-sm font-semibold text-white transition hover:bg-stone-800"
                  >
                    Open Wardrobe &amp; Try On
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddingModalItem(null)}
                  className="h-11 w-full rounded-full bg-stone-100 text-sm font-semibold text-stone-600 transition hover:bg-stone-200"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =====================================================================
          LIVE CAMERA CAPTURE MODAL FOR CLICKING CUSTOMER PICTURE
         ===================================================================== */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/80 p-4">
          <div className="w-full max-w-md rounded-[28px] bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-stone-950">Take Full / Half-Body Picture</h3>
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setCameraOpen(false);
                }}
                className="rounded-full p-1 text-stone-500 hover:bg-stone-100"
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
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#18181b] px-4 text-xs font-semibold text-white"
                >
                  <Upload className="h-4 w-4" />
                  <span>Choose Photo From Device</span>
                </button>
              </div>
            ) : (
              <>
                <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-stone-900">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-white/50" />
                </div>

                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={snapCameraPicture}
                    className="inline-flex h-12 items-center gap-2 rounded-full bg-[#ea580c] px-6 text-sm font-bold text-white shadow-sm hover:bg-[#c2410c]"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Capture Picture</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          DARK FLOATING BOTTOM PILL NAVIGATION DOCK (MATCHES REFERENCE IMAGE 3)
          + HOME BAR COMPACT DOCK (HOME / SEARCH / WARDROBE / CART / PROFILE)
         ===================================================================== */}
      {!addingModalItem && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-4">
          <nav
            aria-label="Fashion store navigation"
            className="pointer-events-auto flex items-center gap-2 rounded-full bg-[#262629] px-3 py-2 text-white shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setActiveTab("home")}
              aria-label="Home"
              className={`grid h-10 w-10 place-items-center rounded-full transition ${
                activeTab === "home" ? "bg-white text-stone-950" : "text-white/75 hover:bg-white/10"
              }`}
            >
              <Home className="h-4.5 w-4.5" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("wardrobe")}
              aria-label="Wardrobe"
              className={`relative grid h-10 w-10 place-items-center rounded-full transition ${
                activeTab === "wardrobe" ? "bg-white text-stone-950" : "text-white/75 hover:bg-white/10"
              }`}
            >
              <HangerIcon className="h-4.5 w-4.5" />
              {wardrobe.length > 0 && (
                <span
                  className="num absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold text-white"
                  style={{ backgroundColor: accentColor }}
                >
                  {wardrobe.length}
                </span>
              )}
            </button>

            {/* Center Animated AI Probe Button -> Opens Camera / Try-On Body Flow */}
            <button
              type="button"
              onClick={() => {
                setActiveTab("wardrobe");
                void openCameraCapture();
              }}
              title="Click Picture for AI Body Try-On"
              className="mx-1 grid h-11 w-11 place-items-center rounded-full transition active:scale-90"
            >
              <AiProbeOrb size="sm" tone="opal" />
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("cart")}
              aria-label="Cart"
              className={`relative grid h-10 w-10 place-items-center rounded-full transition ${
                activeTab === "cart" ? "bg-white text-stone-950" : "text-white/75 hover:bg-white/10"
              }`}
            >
              <ShoppingBag className="h-4.5 w-4.5" />
              {totalCartItems > 0 && (
                <span
                  className="num absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9px] font-bold text-white"
                  style={{ backgroundColor: accentColor }}
                >
                  {totalCartItems}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("profile")}
              aria-label="Profile Settings"
              className={`grid h-10 w-10 place-items-center rounded-full transition ${
                activeTab === "profile" ? "bg-white text-stone-950" : "text-white/75 hover:bg-white/10"
              }`}
            >
              {activeTab === "wardrobe" ? (
                <Settings className="h-4.5 w-4.5" />
              ) : (
                <User className="h-4.5 w-4.5" />
              )}
            </button>
          </nav>
        </div>
      )}
    </div>
  );
}

export default function FashionStorePage() {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-screen place-items-center bg-[#faf7f5] text-stone-700">
          <div className="flex flex-col items-center gap-3">
            <AiProbeOrb size="lg" tone="amber" />
            <span className="text-sm font-semibold">Loading Fashion Store...</span>
          </div>
        </div>
      }
    >
      <FashionStoreContent />
    </Suspense>
  );
}

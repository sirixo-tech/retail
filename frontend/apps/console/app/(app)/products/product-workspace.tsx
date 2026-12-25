"use client";

import {
  Button,
  DEFAULT_BRAND_CONFIG,
  DatePicker,
  DateTimePicker,
  FilterControlsRow,
  FilterPanel,
  FilterSearchRow,
  FilterSegmentedTabs,
  FilterSummaryBar,
  InfoTooltip,
  PageHeader,
  PaginationBar,
  confirmAction,
  notify,
  useBrandConfig,
} from "@selfx/ui";
import { formatInr } from "@selfx/types";
import { EntityAiImageModal } from "./entity-ai-image-modal";
import { SharedCatalogBrowser } from "./shared-catalog-browser";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Barcode,
  Boxes,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FolderTree,
  Globe,
  ImagePlus,
  Languages,
  Layers,
  Loader2,
  MoreHorizontal,
  Package,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Stethoscope,
  Store,
  Tag,
  Trash2,
  Upload,
  Wand2,
  Warehouse,
  X,
} from "lucide-react";
import {
  OpeningStockCard,
  WarehouseOnlyGuardrailBanner,
  type OpeningStockLocation,
} from "./opening-stock-card";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { isUnlimitedAiCredits, safeParseJson } from "@/lib/ai-helpers";
import { renderCode128Svg } from "../../lib/barcode-utils";
import { ProductImageStudio } from "./ai-image-studio";
import { ProductLivePreview } from "./product-live-preview";
import { ProductStudioComboCard } from "./product-studio-combo-card";
import { ProductStudioVariantsMatrix } from "./product-studio-variants-matrix";
import {
  computeExpiryFromShelfLife,
  getRecommendedFashionSizes,
  isComboItem,
  isServiceItem,
  normalizeProductType,
  printThermalQuickLabelFrame,
  productBarcodeValue,
  randomCode,
  slugifyVariantToken,
  token,
} from "./products-helpers";
import { BulkProductImportPanel, CsvBox } from "./products-import-panel";
import {
  ProductsBulkTranslateModal,
  ProductsDeleteModal,
  ProductsPrintLabelModal,
  ProductsQuickCreateModal,
  ProductsTranslateModal,
} from "./products-modals";
import {
  FASHION_APPAREL_CATEGORIES,
  FASHION_MODE_CATEGORIES,
  GST_STANDARD_SLABS,
  INVENTORY_TYPE_OPTIONS,
  LABEL_SETTINGS_KEY,
  PACKAGING_TYPE_OPTIONS,
  PRODUCT_FORM_OPTIONS,
  SELLING_FORMAT_OPTIONS,
  STORAGE_TYPE_OPTIONS,
  TRANSLATION_LANGUAGES,
  viewMeta,
  type BrandRow,
  type BulkTranslateResult,
  type CategoryRow,
  type ComboComponentDraft,
  type InventoryClassification,
  type InventoryTypeOption,
  type Item,
  type OpeningAllocationInput,
  type RetailProductType,
  type ShelfLifeUnit,
  type SupplierOption,
  type UnitRow,
  type VariantDraft,
  type View,
} from "./products-types";
import { ProductsVirtualTable } from "./products-virtual-table";

export type { View };

export function ProductWorkspace({
  view,
  onOpenCategoryImport,
  refreshToken,
  initialCategoryId,
}: {
  view: View;
  onOpenCategoryImport?: () => void;
  refreshToken?: number;
  initialCategoryId?: string;
}) {
  const brandConfig = useBrandConfig();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState<string>(DEFAULT_BRAND_CONFIG.app_name);
  const [workspaceError, setWorkspaceError] = useState<{
    message: string;
    canRetry: boolean;
  } | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [labels, setLabels] = useState<{ sku: string; name: string; selling_price_paise: number }[]>([]);
  const [masters, setMasters] = useState<{ id: string; name: string; reference_mrp_paise?: number | null; barcodes?: { value: string }[] }[]>([]);
  const [addedMasters, setAddedMasters] = useState<Record<string, boolean>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  // List filters
  const [query, setQuery] = useState("");
  const [codeQuery, setCodeQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "in" | "low" | "out">("all");
  const [productsPage, setProductsPage] = useState(1);
  const [productsPerPage, setProductsPerPage] = useState(25);
  const [availabilityFilter, setAvailabilityFilter] = useState<"all" | "available" | "unavailable">("all");

  // Categories, Sub-Categories, Brands & Units search & filter states
  const [catQuery, setCatQuery] = useState("");
  const [catStatusFilter, setCatStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [subCatQuery, setSubCatQuery] = useState("");
  const [subCatParentFilter, setSubCatParentFilter] = useState("");
  const [brandQuery, setBrandQuery] = useState("");
  const [brandStatusFilter, setBrandStatusFilter] = useState<"all" | "featured" | "active">("all");
  const [unitQuery, setUnitQuery] = useState("");
  const [unitFilter, setUnitFilter] = useState<"all" | "base" | "decimal">("all");

  // Row Actions / Quick Modals (Available toggle, Print Label, AI Translate, Bulk Translate, Duplicate, Delete)
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);
  const [printLabelItem, setPrintLabelItem] = useState<Item | null>(null);
  const [labelPrintingBusy, setLabelPrintingBusy] = useState(false);
  const [translateItem, setTranslateItem] = useState<Item | null>(null);
  const [translateLang, setTranslateLang] = useState<string>("kn");
  const [translatedName, setTranslatedName] = useState("");
  const [translatedDesc, setTranslatedDesc] = useState("");
  const [aiTranslating, setAiTranslating] = useState(false);
  const setAiTranslateError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };
  const [savingTranslation, setSavingTranslation] = useState(false);
  const [bulkTranslateOpen, setBulkTranslateOpen] = useState(false);
  const [bulkTranslateLang, setBulkTranslateLang] = useState<string>("kn");
  const [bulkOverwrite, setBulkOverwrite] = useState(false);
  const [bulkTranslating, setBulkTranslating] = useState(false);
  const [bulkResult, setBulkResult] = useState<{
    translated_count: number;
    skipped_count: number;
    total_count: number;
    provider?: string | null;
  } | null>(null);
  const setBulkError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };
  const [pendingDeleteItem, setPendingDeleteItem] = useState<Item | null>(null);

  // Create Product controlled state
  const [prodType, setProdType] = useState<RetailProductType>("Single");
  const [prodName, setProdName] = useState("");
  const [prodSku, setProdSku] = useState(() => randomCode());
  const [prodBarcode, setProdBarcode] = useState("");
  const [prodSymbology, setProdSymbology] = useState("CODE128");
  const [prodCategoryId, setProdCategoryId] = useState("");
  const [prodSubCategoryId, setProdSubCategoryId] = useState("");
  const [prodBrandId, setProdBrandId] = useState("");
  const [prodUnitId, setProdUnitId] = useState("");
  const [prodCost, setProdCost] = useState("");
  const [prodPrice, setProdPrice] = useState("");
  const [priceEffectiveFrom, setPriceEffectiveFrom] = useState("");
  const [prodMrp, setProdMrp] = useState("");
  const [mrpManuallyEdited, setMrpManuallyEdited] = useState(false);
  const [prodWholesale, setProdWholesale] = useState("");
  const [prodMinPrice, setProdMinPrice] = useState("");
  const [prodGst, setProdGst] = useState("0");
  const [prodCess, setProdCess] = useState("");
  const [storeDefaultGstPct, setStoreDefaultGstPct] = useState("0");
  const [storeTaxPolicy, setStoreTaxPolicy] = useState<{
    taxEnabled: boolean;
    taxScope: "global" | "per_product";
    globalTaxRates: Array<{ name: string; rate_bps: number; rate_percent?: number; mode?: string }>;
  }>({
    taxEnabled: true,
    taxScope: "per_product",
    globalTaxRates: [],
  });
  const prodGstTouchedRef = useRef(false);
  const [prodDiscountType, setProdDiscountType] = useState("Fixed");
  const [prodDiscount, setProdDiscount] = useState("0");
  const [prodHsn, setProdHsn] = useState("");
  const [stockLocations, setStockLocations] = useState<OpeningStockLocation[]>([]);
  const [openingQtyByLoc, setOpeningQtyByLoc] = useState<Record<string, string>>({});
  const [savingProduct, setSavingProduct] = useState(false);

  useEffect(() => {
    if (view !== "create" && view !== "list") return;
    let cancelled = false;
    Promise.all([
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([storeBody, whBody]) => {
        if (cancelled) return;
        const storeRaw: Array<Record<string, unknown>> = Array.isArray(storeBody?.data?.stores)
          ? storeBody.data.stores
          : Array.isArray(storeBody?.data)
            ? storeBody.data
            : Array.isArray(storeBody)
              ? storeBody
              : [];
        const whRaw: Array<Record<string, unknown>> = Array.isArray(whBody?.data?.warehouses)
          ? whBody.data.warehouses
          : Array.isArray(whBody?.data)
            ? whBody.data
            : [];

        const byId = new Map<string, OpeningStockLocation>();

        // 1. Parse all active Retail Stores & Warehouses from /api/v1/stores
        for (const s of storeRaw) {
          if (!s?.id) continue;
          if (s.status && String(s.status).toLowerCase() !== "active") continue;
          const role = String(s.location_role || s.kind || "store").toLowerCase();
          const isWh = role === "warehouse" || role === "dark_store" || Boolean(s.is_warehouse);
          const id = String(s.id);
          byId.set(id, {
            id,
            name: String(s.name || (isWh ? "Warehouse" : "Retail Store")),
            kind: isWh ? "warehouse" : "store",
            is_default: !isWh && Boolean(s.is_default),
            accepts_online_orders: Boolean(s.accepts_online_orders),
            code: s.code ? String(s.code) : null,
          });
        }

        // 2. Merge all active Warehouses from /api/v1/warehouses (deduplicating by id)
        for (const w of whRaw) {
          if (!w?.id) continue;
          if (w.status && String(w.status).toLowerCase() !== "active") continue;
          const id = String(w.id);
          const existing = byId.get(id);
          byId.set(id, {
            id,
            name: String(w.name || existing?.name || "Warehouse"),
            kind: "warehouse",
            is_default: false,
            accepts_online_orders: Boolean(w.accepts_online_orders ?? existing?.accepts_online_orders),
            code: w.code ? String(w.code) : (existing?.code ?? null),
          });
        }

        const merged = Array.from(byId.values()).sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === "store" ? -1 : 1;
          if (a.kind === "store" && Boolean(a.is_default) !== Boolean(b.is_default)) {
            return a.is_default ? -1 : 1;
          }
          return a.name.localeCompare(b.name);
        });
        setStockLocations(merged);

        const activeStoreRow =
          (storeId ? storeRaw.find((s) => String(s?.id) === storeId) : undefined) ??
          storeRaw.find((s) => Boolean(s?.is_default)) ??
          storeRaw[0];
        const rawStoreGstBps = activeStoreRow?.default_gst_bps;
        if (typeof rawStoreGstBps === "number" && Number.isFinite(rawStoreGstBps) && rawStoreGstBps >= 0) {
          const pctStr = String(Number((rawStoreGstBps / 100).toFixed(2)));
          setStoreDefaultGstPct(pctStr);
          if (!prodGstTouchedRef.current) {
            setProdGst(pctStr);
            setProdCustomGstMode(
              !GST_STANDARD_SLABS.includes(pctStr as (typeof GST_STANDARD_SLABS)[number]),
            );
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [view, storeId]);

  const effectiveStockLocations = useMemo<OpeningStockLocation[]>(() => {
    if (stockLocations.length > 0) return stockLocations;
    if (storeId) {
      return [
        {
          id: storeId,
          name: storeName || "Default Store",
          kind: "store",
          is_default: true,
        },
      ];
    }
    return [];
  }, [stockLocations, storeId, storeName]);

  const primaryRetailStoreId = useMemo<string | null>(() => {
    const def = effectiveStockLocations.find((l) => l.kind === "store" && l.is_default);
    if (def) return def.id;
    const firstStore = effectiveStockLocations.find((l) => l.kind === "store");
    if (firstStore) return firstStore.id;
    return storeId;
  }, [effectiveStockLocations, storeId]);

  const isSingleStoreOnly = useMemo(
    () =>
      effectiveStockLocations.length === 1 &&
      effectiveStockLocations[0].kind === "store",
    [effectiveStockLocations],
  );

  const soldBy: "unit" | "weight" = prodType === "Weighted" ? "weight" : "unit";
  const isPhysicalStockType =
    prodType === "Single" || prodType === "Variable" || prodType === "Weighted";

  const [prodAlertQty, setProdAlertQty] = useState("5");
  const [prodMaxStock, setProdMaxStock] = useState("");
  const [prodReorderQty, setProdReorderQty] = useState("");
  const [prodPreferredSupplierId, setProdPreferredSupplierId] = useState("");
  const [inventoryClassification, setInventoryClassification] =
    useState<InventoryClassification>("company_non_food");
  const [inventoryType, setInventoryType] = useState<InventoryTypeOption>("finished_goods");
  const [prodManufacturer, setProdManufacturer] = useState("");
  const [prodFssaiLicenseNo, setProdFssaiLicenseNo] = useState("");
  const [prodPackSize, setProdPackSize] = useState("");
  const [prodPackConfigUnits, setProdPackConfigUnits] = useState("");
  const [prodPackagingType, setProdPackagingType] = useState("");
  const [prodProductForm, setProdProductForm] = useState("");
  const [prodSellingFormat, setProdSellingFormat] = useState("Pre-packed Unit");
  const [prodStorageType, setProdStorageType] = useState("Ambient / Dry");
  const [prodShelfLifeValue, setProdShelfLifeValue] = useState("");
  const [prodShelfLifeUnit, setProdShelfLifeUnit] = useState<ShelfLifeUnit>("days");
  const [prodCustomGstMode, setProdCustomGstMode] = useState(false);
  const [prodBatchQty, setProdBatchQty] = useState("");
  const [showEditAddVariants, setShowEditAddVariants] = useState(false);
  const [prodPoints, setProdPoints] = useState("0");
  const [prodWeight, setProdWeight] = useState("");
  const [pluCode, setPluCode] = useState("");
  const [minWeightKg, setMinWeightKg] = useState("0.001");
  const [maxWeightKg, setMaxWeightKg] = useState("99");
  const [prodRack, setProdRack] = useState("");
  const [prodNote, setProdNote] = useState("");
  const [prodImage, setProdImage] = useState<string>("");
  const [prodGallery, setProdGallery] = useState<string[]>([]);

  // Status & Feature Toggles
  const [statusActive, setStatusActive] = useState(true);
  const [trackExpiry, setTrackExpiry] = useState(false);
  const [showPharmacyDetails, setShowPharmacyDetails] = useState(false);
  const [pharmacyBatchNumber, setPharmacyBatchNumber] = useState("");
  const [pharmacyMfgDate, setPharmacyMfgDate] = useState("");
  const [pharmacyExpDate, setPharmacyExpDate] = useState("");
  const [pharmacyComposition, setPharmacyComposition] = useState("");
  const [pharmacySchedule, setPharmacySchedule] = useState("OTC");
  const [pharmacyDosageForm, setPharmacyDosageForm] = useState("Tablets");
  const [pharmacyPackSize, setPharmacyPackSize] = useState("10 Tablets / Strip");
  const [pharmacyManufacturer, setPharmacyManufacturer] = useState("");
  const [pharmacyDrugLicense, setPharmacyDrugLicense] = useState("");
  const [pharmacyStorageCondition, setPharmacyStorageCondition] = useState("Room Temperature (< 25°C)");
  const [pharmacyRequiresRx, setPharmacyRequiresRx] = useState(false);
  const [pharmacyIsNarcotic, setPharmacyIsNarcotic] = useState(false);
  const [featuredProduct, setFeaturedProduct] = useState(false);
  const [hideFromOnline, setHideFromOnline] = useState(false);
  const [prodKioskVisible, setProdKioskVisible] = useState(true);

  // Enable Fashion Mode (Apparel & Standalone Fashion Storefront Fields)
  const [fashionModeEnabled, setFashionModeEnabled] = useState(false);
  const [fashionGender, setFashionGender] = useState<"Man" | "Women" | "Kid" | "Unisex">("Women");
  const [fashionCategory, setFashionCategory] = useState("Outerwear");
  const [fashionTryOnZone, setFashionTryOnZone] = useState<"upper_body" | "lower_body" | "dress" | "outerwear">("outerwear");
  const [fashionSizes, setFashionSizes] = useState<string[]>([]);
  const [sizeGuides, setSizeGuides] = useState<Array<{ id: string; name: string; columns: string[]; rows: string[][]; image_url?: string | null; is_active: boolean }>>([]);
  const [fashionSizeGuideId, setFashionSizeGuideId] = useState<string>("");

  useEffect(() => {
    if (view !== "create" && view !== "list") return;
    fetch("/api/v1/catalog/own/size-guides?active_only=1", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.data)) setSizeGuides(j.data);
      })
      .catch(() => {});
  }, [view]);
  const [fashionCustomSize, setFashionCustomSize] = useState("");
  const [fashionColors, setFashionColors] = useState("Graphite, Ivory");
  const [fashionFabric, setFashionFabric] = useState("100% Organic Cotton");
  const [fashionFitType, setFashionFitType] = useState("Regular Fit");
  const [fashionPattern, setFashionPattern] = useState("Solid");
  const [fashionSleeveNeck, setFashionSleeveNeck] = useState("Full Sleeve / Collar");
  const [fashionCare, setFashionCare] = useState("Cold Machine Wash");
  const [fashionSeason, setFashionSeason] = useState("All Season");
  const [fashionSizeGuide, setFashionSizeGuide] = useState("");
  const [fashionCutoutUrl, setFashionCutoutUrl] = useState("");

  // Online Returns & Refunds Policy (always accessible per-product controls)
  const [returnsPolicy, setReturnsPolicy] = useState<{ enabled: boolean; returnWindowDays: number }>({
    enabled: false,
    returnWindowDays: 7,
  });
  const [prodIsReturnable, setProdIsReturnable] = useState(true);
  const [prodReturnWindowDays, setProdReturnWindowDays] = useState("");

  // AI readiness, live credit balance & description generation
  const [aiStatus, setAiStatus] = useState<{
    loaded: boolean;
    ready: boolean;
    imageReady: boolean;
    creditsLeft: number | null;
    unlimited: boolean;
    provider: string | null;
  }>({
    loaded: false,
    ready: false,
    imageReady: false,
    creditsLeft: null,
    unlimited: false,
    provider: null,
  });
  const pendingAiMediaRef = useRef<Map<string, string>>(new Map());
  const [generatingDescription, setGeneratingDescription] = useState(false);

  const refreshAiStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/ai/status", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        setAiStatus((prev) => ({ ...prev, loaded: true, ready: false, imageReady: false }));
        return;
      }
      const aiBody = await safeParseJson<{
        data?: {
          ready?: boolean;
          ai_ready?: boolean;
          image_ai_ready?: boolean;
          credits_left?: number | null;
          unlimited?: boolean;
          provider?: string | null;
        };
      }>(res);
      const d = aiBody?.data;
      if (d) {
        setAiStatus({
          loaded: true,
          ready: Boolean(d.ready ?? d.ai_ready),
          imageReady: d.image_ai_ready !== false,
          creditsLeft: typeof d.credits_left === "number" ? d.credits_left : null,
          unlimited: isUnlimitedAiCredits(d.credits_left, d.unlimited),
          provider: typeof d.provider === "string" ? d.provider : null,
        });
      }
    } catch {
      setAiStatus((prev) => ({ ...prev, loaded: true, ready: false, imageReady: false }));
    }
  }, []);
  const prodNameInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedEditIdRef = useRef<string | null>(null);
  const hydratedCategoryFilterRef = useRef(false);
  const hydratedCreateCategoryRef = useRef<string | null>(null);

  // Edit Modals for List / Categories / Brands / Units
  const [editingItem, setEditingItem] = useState<Item | null>(null);

  // Studio progressive disclosure drawers (zero-clutter defaults)
  const [showCodesAccordion, setShowCodesAccordion] = useState(false);
  const [showAdvancedPricing, setShowAdvancedPricing] = useState(false);
  const [showMultiLocationStock, setShowMultiLocationStock] = useState(false);
  const [showFashionAttrs, setShowFashionAttrs] = useState(false);
  const saveAndAddAnotherRef = useRef(false);

  // Multi-Variant / Grouped Product Matrix (e.g., Rice 5kg, 10kg, 20kg or S / M / L)
  const [variants, setVariants] = useState<VariantDraft[]>([]);
  const [variantInputName, setVariantInputName] = useState("");

  // Combo Bundle Items picker
  const [comboComponents, setComboComponents] = useState<ComboComponentDraft[]>([]);
  const [comboSearchQuery, setComboSearchQuery] = useState("");
  const [comboSearchResults, setComboSearchResults] = useState<Item[]>([]);
  const [comboSearching, setComboSearching] = useState(false);

  // Live debounced search for Combo / Bundle physical items (excludes nested Combos & true Service items)
  useEffect(() => {
    if (prodType !== "Combo" || !storeId) return;
    const q = comboSearchQuery.trim();
    const excludeSelfId = editingItem?.id ?? null;

    if (!q) {
      setComboSearchResults(
        items
          .filter((it) => it.id !== excludeSelfId && !isComboItem(it) && !isServiceItem(it))
          .slice(0, 12),
      );
      setComboSearching(false);
      return;
    }

    let cancelled = false;
    setComboSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/v1/stores/${storeId}/items?search=${encodeURIComponent(q)}&q=${encodeURIComponent(q)}&per_page=25`,
          { credentials: "include", headers: { Accept: "application/json" } },
        );
        const body = (await res.json().catch(() => null)) as { data?: Item[] } | null;
        if (cancelled) return;
        const apiRows = Array.isArray(body?.data) ? body.data : [];
        const needle = q.toLowerCase();
        const localMatches = items.filter(
          (it) =>
            it.name.toLowerCase().includes(needle) ||
            it.sku.toLowerCase().includes(needle) ||
            (it.barcode ?? "").toLowerCase().includes(needle),
        );
        const merged = new Map<string, Item>();
        for (const it of [...apiRows, ...localMatches]) {
          if (!it?.id || it.id === excludeSelfId || isComboItem(it) || isServiceItem(it)) continue;
          if (!merged.has(it.id)) merged.set(it.id, it);
        }
        setComboSearchResults(Array.from(merged.values()).slice(0, 20));
      } catch {
        if (cancelled) return;
        const needle = q.toLowerCase();
        setComboSearchResults(
          items
            .filter(
              (it) =>
                it.id !== excludeSelfId &&
                !isComboItem(it) &&
                !isServiceItem(it) &&
                (it.name.toLowerCase().includes(needle) ||
                  it.sku.toLowerCase().includes(needle)),
            )
            .slice(0, 20),
        );
      } finally {
        if (!cancelled) setComboSearching(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [prodType, storeId, comboSearchQuery, items, editingItem?.id]);

  // Hydrate live stock & cost onto saved Combo bundle items when catalog items load
  useEffect(() => {
    if (prodType !== "Combo" || items.length === 0 || comboComponents.length === 0) return;
    const byId = new Map(items.map((it) => [it.id, it]));
    let changed = false;
    const next = comboComponents.map((c) => {
      const match = byId.get(c.store_item_id);
      if (!match) return c;
      const parsedOnHand = Number(match.on_hand || 0);
      const liveOnHand = Number.isFinite(parsedOnHand) ? parsedOnHand : 0;
      const liveCost = match.cost_paise ?? 0;
      const livePrice = match.selling_price_paise ?? null;
      const liveTrack = match.track_stock !== false;
      const liveSku = c.sku || match.sku;
      const liveUnit = match.unit_short ?? null;
      const liveIsService = isServiceItem(match);
      if (
        c.on_hand !== liveOnHand ||
        c.cost_paise !== liveCost ||
        c.selling_price_paise !== livePrice ||
        c.sku !== liveSku ||
        c.track_stock !== liveTrack ||
        c.unit_short !== liveUnit ||
        c.is_service !== liveIsService
      ) {
        changed = true;
        return {
          ...c,
          sku: liveSku,
          on_hand: liveOnHand,
          cost_paise: liveCost,
          selling_price_paise: livePrice,
          track_stock: liveTrack,
          unit_short: liveUnit,
          is_service: liveIsService,
        };
      }
      return c;
    });
    if (changed) setComboComponents(next);
  }, [prodType, items, comboComponents]);

  // Quick Inline Modals on Create Product page
  const [quickModal, setQuickModal] = useState<null | "category" | "subcategory" | "brand" | "unit">(null);

  const [categoryImageDraft, setCategoryImageDraft] = useState("");
  const [brandImageDraft, setBrandImageDraft] = useState("");
  const [aiEntityModal, setAiEntityModal] = useState<{
    entityType: "category" | "subcategory" | "brand";
    entityId?: string;
    entityName: string;
  } | null>(null);

  // Barcode Label studio options (synchronized via selfx-label-settings-v1)
  const [labelSize, setLabelSize] = useState<"50x25" | "38x25" | "100x50" | "a4_24">("50x25");
  const [labelShowPrice, setLabelShowPrice] = useState(true);
  const [labelShowStore, setLabelShowStore] = useState(true);
  const [labelCopies, setLabelCopies] = useState(1);
  const [labelSettingsLoaded, setLabelSettingsLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(LABEL_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          labelSize?: "50x25" | "38x25" | "100x50" | "a4_24";
          showStoreName?: boolean;
          showPrice?: boolean;
          copies?: number;
        };
        if (parsed.labelSize && ["50x25", "38x25", "100x50", "a4_24"].includes(parsed.labelSize)) {
          setLabelSize(parsed.labelSize);
        }
        if (typeof parsed.showStoreName === "boolean") setLabelShowStore(parsed.showStoreName);
        if (typeof parsed.showPrice === "boolean") setLabelShowPrice(parsed.showPrice);
        if (typeof parsed.copies === "number" && parsed.copies >= 1) {
          setLabelCopies(Math.min(50, Math.max(1, Math.round(parsed.copies))));
        }
      }
    } catch {}
    setLabelSettingsLoaded(true);
  }, []);

  useEffect(() => {
    if (!labelSettingsLoaded) return;
    try {
      window.localStorage.setItem(
        LABEL_SETTINGS_KEY,
        JSON.stringify({
          labelSize,
          showStoreName: labelShowStore,
          showPrice: labelShowPrice,
          copies: labelCopies,
        }),
      );
    } catch {}
  }, [labelSettingsLoaded, labelSize, labelShowStore, labelShowPrice, labelCopies]);

  // Shared Master Catalog import options
  const [catalogMarginPct, setCatalogMarginPct] = useState("10");
  const [catalogOpeningQty, setCatalogOpeningQty] = useState("20");
  const [sharedCatalogEnabled, setSharedCatalogEnabled] = useState<boolean | null>(null);
  const sharedCatalogEnabledRef = useRef<boolean>(false);

  const load = useCallback(async (id: string) => {
    const needCategories =
      view === "list" || view === "create" || view === "categories" || view === "subcategories";
    const needBrands = view === "list" || view === "create" || view === "brands";
    const needUnits = view === "list" || view === "create" || view === "units";
    const needLabels = view === "labels";
    const needCatalog = view === "catalog" && sharedCatalogEnabledRef.current;
    const needReceipt = view === "list" || view === "create" || view === "labels";
    const needAiStatus = view === "list" || view === "create";
    const needSuppliers = view === "list" || view === "create";

    const [stock, cats, brandRows, unitRows, labelRows, catalog, receiptRes, aiStatusRes, supplierRes] = await Promise.all([
      fetch(`/api/v1/stores/${id}/items`, { credentials: "include", headers: { Accept: "application/json" } }),
      needCategories
        ? fetch("/api/v1/catalog/own/categories", { credentials: "include", headers: { Accept: "application/json" } })
        : Promise.resolve(null),
      needBrands
        ? fetch("/api/v1/catalog/own/brands", { credentials: "include", headers: { Accept: "application/json" } })
        : Promise.resolve(null),
      needUnits
        ? fetch("/api/v1/catalog/own/units", { credentials: "include", headers: { Accept: "application/json" } })
        : Promise.resolve(null),
      needLabels
        ? fetch("/api/v1/catalog/own/labels", { credentials: "include", headers: { Accept: "application/json" } })
        : Promise.resolve(null),
      needCatalog
        ? fetch("/api/v1/catalog/products", { credentials: "include", headers: { Accept: "application/json" } })
        : Promise.resolve(null),
      needReceipt
        ? fetch(`/api/v1/stores/${id}/receipt`, { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null)
        : Promise.resolve(null),
      needAiStatus
        ? fetch("/api/v1/ai/status", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null)
        : Promise.resolve(null),
      needSuppliers
        ? fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (stock.status === 403 || (labelRows && labelRows.status === 403)) {
      const forbiddenRes = stock.status === 403 ? stock : labelRows!;
      const errBody = (await forbiddenRes.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      const msg =
        errBody?.error?.message ??
        errBody?.message ??
        "You don't have permission to view this section. Contact your store owner if you need access.";
      setWorkspaceError({ message: msg, canRetry: false });
      return;
    }

    if (stock.ok) setItems(((await stock.json()) as { data: Item[] }).data);
    if (cats && cats.ok) setCategories(((await cats.json()) as { data: CategoryRow[] }).data);
    if (brandRows && brandRows.ok) setBrands(((await brandRows.json()) as { data: BrandRow[] }).data);
    if (unitRows && unitRows.ok) setUnits(((await unitRows.json()) as { data: UnitRow[] }).data);
    if (supplierRes && supplierRes.ok) {
      const supJson = (await supplierRes.json().catch(() => null)) as {
        data?: SupplierOption[] | { data?: SupplierOption[] };
      } | null;
      const supList = Array.isArray(supJson?.data)
        ? supJson.data
        : Array.isArray(supJson?.data?.data)
          ? supJson.data.data
          : [];
      setSuppliers(supList);
    }
    if (labelRows && labelRows.ok) {
      setLabels(((await labelRows.json()) as { data: { sku: string; name: string; selling_price_paise: number }[] }).data);
    }
    if (catalog && catalog.ok) setMasters(((await catalog.json()) as { data: { id: string; name: string }[] }).data);
    if (receiptRes && receiptRes.ok) {
      const rBody = (await receiptRes.json().catch(() => null)) as {
        data?: {
          tax_enabled?: boolean;
          tax_scope?: string;
          global_tax_rates?: Array<{ name?: string; rate_bps?: number; rate_percent?: number; mode?: string }>;
          tax_config?: {
            tax_enabled?: boolean;
            tax_scope?: string;
            global_tax_rates?: Array<{ name?: string; rate_bps?: number; rate_percent?: number; mode?: string }>;
            default_gst_bps?: number | null;
          } | null;
          online_store_settings?: { returns?: { enabled?: boolean; returnWindowDays?: number } };
          store_tax?: { default_gst_bps?: number | null };
          store?: { default_gst_bps?: number | null };
          store_profile?: { default_gst_bps?: number | null };
          tenant_settings?: { defaultGstPercent?: string | number | null };
        };
      } | null;
      const resolvedTaxEnabled =
        typeof rBody?.data?.tax_enabled === "boolean"
          ? rBody.data.tax_enabled
          : typeof rBody?.data?.tax_config?.tax_enabled === "boolean"
            ? rBody.data.tax_config.tax_enabled
            : true;
      const rawTaxScope = String(
        rBody?.data?.tax_scope ?? rBody?.data?.tax_config?.tax_scope ?? "per_product",
      ).toLowerCase();
      const rawGlobalTaxRates = Array.isArray(rBody?.data?.global_tax_rates)
        ? rBody.data.global_tax_rates
        : Array.isArray(rBody?.data?.tax_config?.global_tax_rates)
          ? rBody.data.tax_config.global_tax_rates
          : [];
      setStoreTaxPolicy({
        taxEnabled: resolvedTaxEnabled,
        taxScope: rawTaxScope === "global" ? "global" : "per_product",
        globalTaxRates: rawGlobalTaxRates
          .filter((row) => typeof row?.name === "string" && row.name.trim() !== "")
          .map((row) => ({
            name: String(row.name ?? "").trim(),
            rate_bps:
              typeof row.rate_bps === "number" && Number.isFinite(row.rate_bps)
                ? Math.max(0, Math.round(row.rate_bps))
                : Math.max(0, Math.round((Number(row.rate_percent ?? 0) || 0) * 100)),
            rate_percent:
              typeof row.rate_percent === "number" && Number.isFinite(row.rate_percent)
                ? row.rate_percent
                : typeof row.rate_bps === "number" && Number.isFinite(row.rate_bps)
                  ? Number((row.rate_bps / 100).toFixed(2))
                  : 0,
            mode: typeof row.mode === "string" ? row.mode : "inherit",
          })),
      });
      const r = rBody?.data?.online_store_settings?.returns;
      const rawWindow = Number(r?.returnWindowDays ?? 7);
      setReturnsPolicy({
        enabled: r?.enabled === true,
        returnWindowDays: Number.isFinite(rawWindow) && rawWindow >= 1 ? Math.min(90, Math.round(rawWindow)) : 7,
      });

      const rawBps =
        rBody?.data?.store_tax?.default_gst_bps ??
        rBody?.data?.store?.default_gst_bps ??
        rBody?.data?.store_profile?.default_gst_bps;
      let resolvedDefaultGst: string | null = null;
      if (typeof rawBps === "number" && Number.isFinite(rawBps) && rawBps >= 0) {
        resolvedDefaultGst = String(Number((rawBps / 100).toFixed(2)));
      } else if (
        rBody?.data?.tenant_settings?.defaultGstPercent != null &&
        String(rBody.data.tenant_settings.defaultGstPercent).trim() !== ""
      ) {
        const parsedPct = Number(rBody.data.tenant_settings.defaultGstPercent);
        if (Number.isFinite(parsedPct) && parsedPct >= 0) {
          resolvedDefaultGst = String(Number(parsedPct.toFixed(2)));
        }
      }
      if (resolvedDefaultGst !== null) {
        setStoreDefaultGstPct(resolvedDefaultGst);
        if (!prodGstTouchedRef.current) {
          setProdGst(resolvedDefaultGst);
          setProdCustomGstMode(
            !GST_STANDARD_SLABS.includes(resolvedDefaultGst as (typeof GST_STANDARD_SLABS)[number]),
          );
        }
      }
    }
    if (aiStatusRes) {
      if (aiStatusRes.ok) {
        const aiBody = await safeParseJson<{
          data?: {
            ready?: boolean;
            ai_ready?: boolean;
            image_ai_ready?: boolean;
            credits_left?: number | null;
            unlimited?: boolean;
            provider?: string | null;
          };
        }>(aiStatusRes);
        const d = aiBody?.data;
        if (d) {
          setAiStatus({
            loaded: true,
            ready: Boolean(d.ready ?? d.ai_ready),
            imageReady: d.image_ai_ready !== false,
            creditsLeft: typeof d.credits_left === "number" ? d.credits_left : null,
            unlimited: isUnlimitedAiCredits(d.credits_left, d.unlimited),
            provider: typeof d.provider === "string" ? d.provider : null,
          });
        }
      } else {
        setAiStatus((prev) => ({ ...prev, loaded: true, ready: false, imageReady: false }));
      }
    }
  }, [view]);

  const initSession = useCallback(async () => {
    setWorkspaceError(null);
    let me: Response | null = null;
    try {
      me = await fetch("/api/v1/auth/staff/me", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (me.status === 429 || me.status >= 500) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        me = await fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 700));
      try {
        me = await fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
      } catch {
        me = null;
      }
    }

    if (!me) {
      const msg = "Unable to reach the server. Check your connection and retry.";
      setWorkspaceError({ message: msg, canRetry: true });
      notify.error(msg);
      return;
    }

    if (me.status === 401) {
      window.location.href = "/login";
      return;
    }

    if (me.status === 403) {
      const errBody = (await me.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      const msg =
        errBody?.error?.message ??
        errBody?.message ??
        "You don't have permission to view this section. Contact your store owner if you need access.";
      setWorkspaceError({ message: msg, canRetry: false });
      notify.error(msg);
      return;
    }

    if (!me.ok) {
      const msg =
        me.status === 429
          ? "Too many requests right now. Wait a moment and retry."
          : `Unable to load your workspace (HTTP ${me.status}). Your session is still active — please retry.`;
      setWorkspaceError({ message: msg, canRetry: true });
      notify.error(msg);
      return;
    }

    const meRes = (await me.json()) as {
      data?: {
        store?: { id: string; name?: string; default_gst_bps?: number | null };
        tenant?: { name?: string };
        shared_catalog_enabled?: boolean;
      };
    };
    const catalogEnabled = Boolean(meRes.data?.shared_catalog_enabled);
    sharedCatalogEnabledRef.current = catalogEnabled;
    setSharedCatalogEnabled(catalogEnabled);
    const id = meRes.data?.store?.id;
    if (
      typeof meRes.data?.store?.default_gst_bps === "number" &&
      Number.isFinite(meRes.data.store.default_gst_bps) &&
      meRes.data.store.default_gst_bps >= 0
    ) {
      const pctStr = String(Number((meRes.data.store.default_gst_bps / 100).toFixed(2)));
      setStoreDefaultGstPct(pctStr);
      if (!prodGstTouchedRef.current) {
        setProdGst(pctStr);
        setProdCustomGstMode(
          !GST_STANDARD_SLABS.includes(pctStr as (typeof GST_STANDARD_SLABS)[number]),
        );
      }
    }
    if (meRes.data?.store?.name) {
      setStoreName(meRes.data.store.name);
    } else if (meRes.data?.tenant?.name) {
      setStoreName(meRes.data.tenant.name);
    }
    if (!id) return;
    setStoreId(id);
    await load(id);
  }, [load]);

  useEffect(() => {
    void initSession();
  }, [initSession]);

  useEffect(() => {
    if (refreshToken && refreshToken > 0 && storeId) {
      void load(storeId);
    }
  }, [refreshToken, storeId, load]);

  async function send(
    path: string,
    body: unknown,
    method: "POST" | "PATCH" = "POST",
    options?: { silent?: boolean; skipReload?: boolean },
  ) {
    const response = await fetch(path, {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      data?: { id?: string };
      error?: { message?: string };
      message?: string;
    };
    if (response.ok) {
      if (!options?.silent) notify("Saved successfully.", "ok");
      if (storeId && !options?.skipReload) await load(storeId);
      return payload.data ?? true;
    }
    notify(
      payload.error?.message ?? payload.message ?? "Could not save changes.",
      "error",
    );
    return null;
  }

  async function remove(path: string) {
    const response = await fetch(path, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": token() },
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    if (response.ok) {
      notify("Removed successfully.", "ok");
      if (storeId) await load(storeId);
    } else {
      notify(payload.error?.message ?? "Item is still in use and cannot be removed.", "error");
    }
  }

  function itemTranslationsMap(item: Item): Record<string, { name?: string; description?: string }> {
    if (item.translations && typeof item.translations === "object") {
      return item.translations;
    }
    const raw = (item.details as Record<string, unknown> | null | undefined)?.translations;
    if (raw && typeof raw === "object") {
      return raw as Record<string, { name?: string; description?: string }>;
    }
    return {};
  }

  function itemOriginalDescription(item: Item): string {
    const d = (item.details ?? {}) as Record<string, unknown>;
    return String(d.description || d.note || "").trim();
  }

  async function handleToggleAvailability(item: Item) {
    const prevVal = item.is_available !== false;
    const nextVal = !prevVal;
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, is_available: nextVal } : it)));
    const response = await fetch(`/api/v1/catalog/own/products/${item.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({ is_available: nextVal }),
    });
    if (response.ok) {
      notify(
        nextVal
          ? `"${item.name}" is now Available across all channels.`
          : `"${item.name}" marked Out of Stock across all channels.`,
        "ok",
      );
    } else {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, is_available: prevVal } : it)));
      const err = (await response.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      notify(err.error?.message ?? err.message ?? "Could not update availability.", "error");
    }
  }

  function isCategoryAvailable(cat: CategoryRow): boolean {
    if (typeof cat.is_available === "boolean") return cat.is_available;
    if ((cat.status ?? "active").toLowerCase() !== "active") return false;
    return cat.online_visible !== false;
  }

  function isBrandAvailable(brand: BrandRow): boolean {
    if (typeof brand.is_available === "boolean") return brand.is_available;
    if ((brand.status ?? "active").toLowerCase() !== "active") return false;
    return brand.online_visible !== false;
  }

  async function handleToggleCategoryAvailability(cat: CategoryRow) {
    const prevAvail = isCategoryAvailable(cat);
    const next = !prevAvail;
    const nextStatus = next ? "active" : "inactive";
    setCategories((prev) =>
      prev.map((c) =>
        c.id === cat.id
          ? {
              ...c,
              is_available: next,
              status: nextStatus,
              online_visible: next,
              kiosk_visible: next,
            }
          : c,
      ),
    );
    const response = await fetch(`/api/v1/catalog/own/categories/${cat.id}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({
        is_available: next,
        status: nextStatus,
        online_visible: next,
        kiosk_visible: next,
      }),
    });
    if (response.ok) {
      notify(
        next
          ? `"${cat.name}" is now Available across all channels.`
          : `"${cat.name}" hidden across all channels.`,
        "ok",
      );
    } else {
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? cat : c)));
      const err = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
      };
      notify(err.error?.message ?? err.message ?? "Could not update availability.", "error");
    }
  }

  async function handleToggleBrandAvailability(brand: BrandRow) {
    const prevAvail = isBrandAvailable(brand);
    const next = !prevAvail;
    const nextStatus = next ? "active" : "inactive";
    setBrands((prev) =>
      prev.map((b) =>
        b.id === brand.id
          ? {
              ...b,
              is_available: next,
              status: nextStatus,
              online_visible: next,
              kiosk_visible: next,
            }
          : b,
      ),
    );
    const response = await fetch(`/api/v1/catalog/own/brands/${brand.id}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({
        name: brand.name,
        is_available: next,
        status: nextStatus,
        online_visible: next,
        kiosk_visible: next,
      }),
    });
    if (response.ok) {
      notify(
        next
          ? `"${brand.name}" is now Available across all channels.`
          : `"${brand.name}" hidden across all channels.`,
        "ok",
      );
    } else {
      setBrands((prev) => prev.map((b) => (b.id === brand.id ? brand : b)));
      const err = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
      };
      notify(err.error?.message ?? err.message ?? "Could not update availability.", "error");
    }
  }

  async function handleDuplicateProduct(item: Item) {
    setOpenActionMenuId(null);
    const response = await fetch(`/api/v1/catalog/own/products/${item.id}/duplicate`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": token() },
    });
    const payload = (await response.json().catch(() => ({}))) as {
      data?: { name?: string };
      error?: { message?: string };
      message?: string;
    };
    if (response.ok) {
      notify(`Duplicated "${payload.data?.name || item.name}".`, "ok");
      if (storeId) await load(storeId);
    } else {
      notify(payload.error?.message ?? payload.message ?? "Could not duplicate product.", "error");
    }
  }

  function openSingleTranslateModal(item: Item, langCode = translateLang || "kn") {
    setOpenActionMenuId(null);
    setTranslateItem(item);
    setTranslateLang(langCode);
    setAiTranslateError(null);
    const saved = itemTranslationsMap(item)[langCode];
    setTranslatedName(saved?.name ?? "");
    setTranslatedDesc(saved?.description ?? "");
  }

  function handleTranslateLanguageChange(nextLang: string) {
    setTranslateLang(nextLang);
    setAiTranslateError(null);
    if (!translateItem) return;
    const saved = itemTranslationsMap(translateItem)[nextLang];
    setTranslatedName(saved?.name ?? "");
    setTranslatedDesc(saved?.description ?? "");
  }

  async function handleRunAiTranslate() {
    if (!translateItem) return;
    const langObj = TRANSLATION_LANGUAGES.find((l) => l.code === translateLang) ?? TRANSLATION_LANGUAGES[0];
    setAiTranslating(true);
    setAiTranslateError(null);
    try {
      const response = await fetch("/api/v1/ai/translate-product", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          name: translateItem.name,
          description: itemOriginalDescription(translateItem),
          target_language: langObj.label,
          language_code: langObj.code,
          store_item_id: translateItem.id,
        }),
      });
      const payload = (await safeParseJson<{
        data?: { name?: string; description?: string; provider?: string; credits_left?: number | null; unlimited?: boolean };
        error?: { message?: string };
        message?: string;
      }>(response)) ?? {};
      if (!response.ok || !payload.data) {
        setAiTranslateError(
          payload.error?.message ??
            payload.message ??
            "AI translation failed. Check Super Admin AI Settings.",
        );
        return;
      }
      setTranslatedName(payload.data.name ?? "");
      if (typeof payload.data.description === "string") {
        setTranslatedDesc(payload.data.description);
      }
      if (typeof payload.data.credits_left === "number") {
        setAiStatus((prev) => ({
          ...prev,
          creditsLeft: payload.data!.credits_left!,
          unlimited: isUnlimitedAiCredits(payload.data!.credits_left, payload.data!.unlimited),
        }));
      } else {
        void refreshAiStatus();
      }
      notify(`Translated with ${payload.data.provider || "AI"}.`, "ok");
    } catch {
      setAiTranslateError("Network error while calling AI translation service.");
    } finally {
      setAiTranslating(false);
    }
  }

  async function handleSaveTranslation() {
    if (!translateItem || !translatedName.trim()) {
      setAiTranslateError("Translated product name cannot be empty.");
      return;
    }
    setSavingTranslation(true);
    setAiTranslateError(null);
    try {
      const updatedMap = {
        ...itemTranslationsMap(translateItem),
        [translateLang]: {
          name: translatedName.trim(),
          description: translatedDesc.trim(),
        },
      };
      const response = await fetch(`/api/v1/catalog/own/products/${translateItem.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({ translations: updatedMap }),
      });
      if (response.ok) {
        setItems((prev) =>
          prev.map((it) => (it.id === translateItem.id ? { ...it, translations: updatedMap } : it)),
        );
        notify("Product translation saved.", "ok");
        setTranslateItem(null);
      } else {
        const err = (await response.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
        setAiTranslateError(err.error?.message ?? err.message ?? "Could not save translation.");
      }
    } finally {
      setSavingTranslation(false);
    }
  }

  async function handleRunBulkTranslate() {
    const langObj =
      TRANSLATION_LANGUAGES.find((l) => l.code === bulkTranslateLang) ?? TRANSLATION_LANGUAGES[0];
    setBulkTranslating(true);
    setBulkError(null);
    setBulkResult(null);
    try {
      const response = await fetch("/api/v1/ai/translate-all-products", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          target_language: langObj.label,
          language_code: langObj.code,
          overwrite: bulkOverwrite,
        }),
      });
      const payload = (await safeParseJson<{
        data?: {
          translated_count: number;
          skipped_count: number;
          total_count: number;
          provider?: string | null;
          credits_left?: number | null;
          unlimited?: boolean;
        };
        error?: { message?: string };
        message?: string;
      }>(response)) ?? {};
      if (!response.ok || !payload.data) {
        setBulkError(
          payload.error?.message ??
            payload.message ??
            "Bulk AI translation failed. Ensure an AI API key is configured in Super Admin.",
        );
        return;
      }
      setBulkResult(payload.data);
      notify(`Translated ${payload.data.translated_count} items into ${langObj.label}.`, "ok");
      if (typeof payload.data.credits_left === "number") {
        setAiStatus((prev) => ({
          ...prev,
          creditsLeft: payload.data!.credits_left!,
          unlimited: isUnlimitedAiCredits(payload.data!.credits_left, payload.data!.unlimited),
        }));
      }
      if (storeId) {
        await load(storeId);
      } else {
        await refreshAiStatus();
      }
    } catch {
      setBulkError("Network error while running bulk AI translation.");
    } finally {
      setBulkTranslating(false);
    }
  }

  function printThermalQuickLabel() {
    if (!printLabelItem) return;
    printThermalQuickLabelFrame({
      item: printLabelItem,
      labelSize,
      labelCopies,
      labelShowStore,
      labelShowPrice,
      storeName,
      brandAppName: brandConfig.app_name,
    });
  }

  async function handleQueueThermalLabel() {
    if (!printLabelItem) return;
    setLabelPrintingBusy(true);
    try {
      const response = await fetch("/api/v1/print-jobs", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          kind: "label",
          store_id: storeId || undefined,
          store_item_id: printLabelItem.id,
          copies: labelCopies,
          payload: {
            label_size: labelSize,
            show_store_name: labelShowStore,
            show_price: labelShowPrice,
            barcode: productBarcodeValue(printLabelItem),
            name: printLabelItem.name,
            selling_price_paise: printLabelItem.selling_price_paise,
          },
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (response.ok) {
        notify(`Queued ${labelCopies} label(s) to thermal printer.`, "ok");
      } else {
        notify(
          payload.error?.message ??
            payload.message ??
            "No paired thermal printer found — use Print Label below or pair under Printers.",
          "error",
        );
      }
    } catch {
      notify("Could not reach thermal print queue.", "error");
    } finally {
      setLabelPrintingBusy(false);
    }
  }

  function readCategoryImage(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const source = typeof reader.result === "string" ? reader.result : "";
      if (!source) return;
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 640 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          setCategoryImageDraft(source);
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        setCategoryImageDraft(canvas.toDataURL("image/jpeg", 0.82));
      };
      image.src = source;
    };
    reader.readAsDataURL(file);
  }

  function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        if (!result) return;
        setProdGallery((prev) => {
          const next = [...prev, result];
          if (!prodImage) setProdImage(result);
          return next;
        });
      };
      reader.readAsDataURL(file);
    });
  }

  function suggestNextPlu(): string {
    let maxPlu = 100;
    for (const it of items) {
      const p = Number(String(it.details?.plu ?? "").replace(/\D/g, ""));
      if (Number.isFinite(p) && p > maxPlu) {
        maxPlu = p;
      }
    }
    return String(maxPlu + 1);
  }

  function handleSelectProductType(nextType: RetailProductType) {
    setProdType(nextType);
    if (nextType === "Weighted") {
      if (!pluCode.trim()) setPluCode(suggestNextPlu());
      setProdSellingFormat("Loose / Counter-Weighed");
    } else if (nextType === "Combo") {
      setProdSellingFormat("Combo");
      setTrackExpiry(false);
    } else if (nextType === "Service") {
      setInventoryType("service");
      setTrackExpiry(false);
    }
  }

  function handleMfgDateChange(iso: string) {
    setPharmacyMfgDate(iso);
    const autoExp = computeExpiryFromShelfLife(iso, prodShelfLifeValue, prodShelfLifeUnit);
    if (autoExp) {
      setPharmacyExpDate(autoExp);
    }
  }

  function handleShelfLifeChange(nextVal: string, nextUnit: ShelfLifeUnit) {
    setProdShelfLifeValue(nextVal);
    setProdShelfLifeUnit(nextUnit);
    const autoExp = computeExpiryFromShelfLife(pharmacyMfgDate, nextVal, nextUnit);
    if (autoExp) {
      setPharmacyExpDate(autoExp);
    }
  }

  function handleBiDirPriceChange(nextPriceStr: string) {
    setProdPrice(nextPriceStr);
    const nextPrice = Number(nextPriceStr);
    if (!mrpManuallyEdited) {
      setProdMrp(nextPriceStr);
      setProdDiscount("0");
      return;
    }
    const curMrp = Number(prodMrp);
    if (Number.isFinite(curMrp) && curMrp > 0 && Number.isFinite(nextPrice) && nextPrice >= 0) {
      const diff = Math.max(0, curMrp - nextPrice);
      if (prodDiscountType === "Percentage") {
        setProdDiscount(((diff / curMrp) * 100).toFixed(2).replace(/\.00$/, ""));
      } else {
        setProdDiscount(diff.toFixed(2).replace(/\.00$/, ""));
      }
    }
  }

  function handleBiDirMrpChange(nextMrpStr: string) {
    setMrpManuallyEdited(nextMrpStr.trim() !== "");
    setProdMrp(nextMrpStr);
    const nextMrp = Number(nextMrpStr);
    const curPrice = Number(prodPrice);
    const curDisc = Number(prodDiscount);
    if (!Number.isFinite(nextMrp) || nextMrp <= 0) return;
    if (prodPrice.trim() === "" && Number.isFinite(curDisc) && curDisc > 0) {
      const computed =
        prodDiscountType === "Percentage"
          ? Math.max(0, nextMrp * (1 - curDisc / 100))
          : Math.max(0, nextMrp - curDisc);
      setProdPrice(computed.toFixed(2));
    } else if (Number.isFinite(curPrice) && curPrice > 0) {
      const diff = Math.max(0, nextMrp - curPrice);
      if (prodDiscountType === "Percentage") {
        setProdDiscount(((diff / nextMrp) * 100).toFixed(2).replace(/\.00$/, ""));
      } else {
        setProdDiscount(diff.toFixed(2).replace(/\.00$/, ""));
      }
    }
  }

  function handleBiDirDiscountChange(nextDiscStr: string, nextType: string = prodDiscountType) {
    setProdDiscount(nextDiscStr);
    setProdDiscountType(nextType);
    const disc = Number(nextDiscStr);
    const baseMrp = Number(prodMrp || prodPrice);
    if (!Number.isFinite(baseMrp) || baseMrp <= 0 || !Number.isFinite(disc) || disc < 0) return;
    if (!prodMrp.trim() && prodPrice.trim()) {
      setProdMrp(prodPrice);
      setMrpManuallyEdited(true);
    }
    const computed =
      nextType === "Percentage"
        ? Math.max(0, baseMrp * (1 - Math.min(100, disc) / 100))
        : Math.max(0, baseMrp - disc);
    setProdPrice(computed.toFixed(2));
  }

  function addVariantRow(rawName: string, attributes?: Record<string, string>) {
    const trimmed = rawName.trim();
    if (!trimmed) return false;
    if (variants.some((v) => v.name.toLowerCase() === trimmed.toLowerCase())) {
      return false;
    }
    const base = prodSku.trim();
    const tokenSlug = slugifyVariantToken(trimmed);
    const candidateSku = base ? `${base}-${tokenSlug}` : randomCode("VAR");
    const uniqueSku = variants.some((v) => v.sku.toLowerCase() === candidateSku.toLowerCase())
      ? randomCode("VAR")
      : candidateSku;
    setVariants((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        sku: uniqueSku,
        barcode: "",
        cost: prodCost,
        price: prodPrice,
        mrp: prodMrp || prodPrice,
        attributes,
        qty_by_loc: {},
        batch_number: pharmacyBatchNumber.trim(),
        manufacturing_date: pharmacyMfgDate,
        expiry_date: pharmacyExpDate,
      },
    ]);
    return true;
  }

  function generateFashionVariants() {
    const colors = fashionColors
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean);
    const sizes = fashionSizes.map((s) => s.trim()).filter(Boolean);

    if (sizes.length === 0 && colors.length === 0) {
      notify("Select at least one size or enter colors first.", "warning");
      return;
    }

    const candidates: Array<{ name: string; attributes: Record<string, string>; suffix: string }> = [];
    if (sizes.length > 0 && colors.length > 0) {
      for (const sz of sizes) {
        for (const col of colors) {
          candidates.push({
            name: `${sz} / ${col}`,
            attributes: { size: sz, color: col },
            suffix: `${slugifyVariantToken(sz)}-${slugifyVariantToken(col)}`,
          });
        }
      }
    } else if (sizes.length > 0) {
      for (const sz of sizes) {
        candidates.push({
          name: sz,
          attributes: { size: sz },
          suffix: slugifyVariantToken(sz),
        });
      }
    } else {
      for (const col of colors) {
        candidates.push({
          name: col,
          attributes: { color: col },
          suffix: slugifyVariantToken(col),
        });
      }
    }

    if (!editingItem && prodType !== "Variable") {
      setProdType("Variable");
    }

    const existingNames = new Set(variants.map((v) => v.name.toLowerCase()));
    const existingSkus = new Set(variants.map((v) => v.sku.toLowerCase()));
    const base = prodSku.trim();
    const toAppend: VariantDraft[] = [];

    for (const c of candidates) {
      if (existingNames.has(c.name.toLowerCase())) continue;
      existingNames.add(c.name.toLowerCase());
      let sku = base ? `${base}-${c.suffix}` : randomCode("VAR");
      if (existingSkus.has(sku.toLowerCase())) {
        sku = randomCode("VAR");
      }
      existingSkus.add(sku.toLowerCase());
      toAppend.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: c.name,
        sku,
        barcode: "",
        cost: prodCost,
        price: prodPrice,
        mrp: prodMrp || prodPrice,
        attributes: c.attributes,
        qty_by_loc: {},
        batch_number: pharmacyBatchNumber.trim(),
        manufacturing_date: pharmacyMfgDate,
        expiry_date: pharmacyExpDate,
      });
    }

    if (toAppend.length === 0) {
      notify("All Size × Color variants already exist in the matrix.", "info");
      return;
    }

    setVariants((prev) => [...prev, ...toAppend]);
    notify(`Generated ${toAppend.length} ${toAppend.length === 1 ? "variant" : "variants"} from Sizes × Colors.`, "ok");
  }

  function addComboComponentItem(item: Item) {
    setComboComponents((prev) => {
      const existing = prev.find((c) => c.store_item_id === item.id);
      if (existing) {
        return prev.map((c) =>
          c.store_item_id === item.id ? { ...c, qty: Number((c.qty + 1).toFixed(3)) } : c,
        );
      }
      return [
        ...prev,
        {
          store_item_id: item.id,
          sku: item.sku,
          name: item.name,
          qty: 1,
          on_hand: Number(item.on_hand || 0),
          cost_paise: item.cost_paise ?? 0,
          selling_price_paise: item.selling_price_paise ?? null,
          track_stock: item.track_stock !== false,
          unit_short: item.unit_short ?? null,
          is_service: isServiceItem(item),
        },
      ];
    });
  }

  function resetProductStudioForm(options?: { keepContext?: boolean }) {
    const keepContext = Boolean(options?.keepContext);
    if (!keepContext) {
      setProdType("Single");
      setProdCategoryId("");
      setProdSubCategoryId("");
      setProdBrandId("");
      setProdUnitId("");
      prodGstTouchedRef.current = false;
      setProdGst(storeDefaultGstPct || "0");
      setStatusActive(true);
      setHideFromOnline(false);
      setProdKioskVisible(true);
      setFashionModeEnabled(false);
      setFashionGender("Women");
      setFashionCategory("Outerwear");
      setFashionTryOnZone("outerwear");
      setFashionSizes([]);
      setFashionSizeGuideId("");
      setFashionCustomSize("");
      setFashionColors("Graphite, Ivory");
      setFashionFabric("100% Organic Cotton");
      setFashionFitType("Regular Fit");
      setFashionPattern("Solid");
      setFashionSleeveNeck("Full Sleeve / Collar");
      setFashionCare("Cold Machine Wash");
      setFashionSeason("All Season");
      setFashionSizeGuide("");
      setFashionCutoutUrl("");
      setTrackExpiry(false);
      setShowPharmacyDetails(false);
      setProdIsReturnable(true);
      setProdReturnWindowDays("");
      setInventoryClassification("company_non_food");
      setInventoryType("finished_goods");
      setProdSellingFormat("Pre-packed Unit");
      setProdStorageType("Ambient / Dry");
      setProdCustomGstMode(
        !GST_STANDARD_SLABS.includes((storeDefaultGstPct || "0") as (typeof GST_STANDARD_SLABS)[number]),
      );
    }
    setProdName("");
    setProdSku(randomCode());
    setProdBarcode("");
    setProdSymbology("CODE128");
    setProdCost("");
    setProdPrice("");
    setProdMrp("");
    setMrpManuallyEdited(false);
    setProdWholesale("");
    setProdMinPrice("");
    setProdDiscountType("Fixed");
    setProdDiscount("0");
    setProdCess("");
    setProdHsn("");
    setOpeningQtyByLoc({});
    setProdAlertQty("5");
    setProdMaxStock("");
    setProdReorderQty("");
    setProdPreferredSupplierId("");
    setProdManufacturer("");
    setProdFssaiLicenseNo("");
    setProdPackSize("");
    setProdPackConfigUnits("");
    setProdPackagingType("");
    setProdProductForm("");
    setProdShelfLifeValue("");
    setProdShelfLifeUnit("days");
    setProdBatchQty("");
    setShowEditAddVariants(false);
    setProdPoints("0");
    setProdWeight("");
    setPluCode(keepContext && prodType === "Weighted" ? suggestNextPlu() : "");
    setMinWeightKg("0.001");
    setMaxWeightKg("99");
    setProdRack("");
    setProdNote("");
    setProdImage("");
    setProdGallery([]);
    setFeaturedProduct(false);
    setPharmacyBatchNumber("");
    setPharmacyMfgDate("");
    setPharmacyExpDate("");
    setPharmacyComposition("");
    setPharmacySchedule("OTC");
    setPharmacyDosageForm("Tablets");
    setPharmacyPackSize("10 Tablets / Strip");
    setPharmacyManufacturer("");
    setPharmacyDrugLicense("");
    setPharmacyStorageCondition("Room Temperature (< 25°C)");
    setPharmacyRequiresRx(false);
    setPharmacyIsNarcotic(false);
    setVariants([]);
    setVariantInputName("");
    setComboComponents([]);
    setComboSearchQuery("");
    setPriceEffectiveFrom("");
    setShowCodesAccordion(false);
    setShowAdvancedPricing(false);
    setShowMultiLocationStock(false);
    setShowFashionAttrs(false);
  }

  async function handleResetStudioForm() {
    const isDirty = Boolean(
      prodName.trim() ||
        prodPrice.trim() ||
        prodCost.trim() ||
        prodNote.trim() ||
        prodImage ||
        prodGallery.length > 0 ||
        variants.length > 0 ||
        comboComponents.length > 0 ||
        Object.values(openingQtyByLoc).some((v) => Number(v) > 0),
    );
    if (isDirty) {
      const ok = await confirmAction({
        title: "Reset product form?",
        message: "This clears all entered product details so you can start fresh.",
        confirmLabel: "Reset Form",
        cancelLabel: "Keep Editing",
        tone: "danger",
      });
      if (!ok) return;
    }
    resetProductStudioForm();
    notify("Product form cleared.", "info");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startEditingProduct(item: Item) {
    const d = (item.details ?? {}) as Record<string, any>;
    const normalizedType = normalizeProductType(item);
    setEditingItem(item);
    setPriceEffectiveFrom("");
    setProdType(normalizedType);
    setProdName(item.name || "");
    setProdSku(item.sku || "");
    setProdBarcode(String(d.predefined_barcode || d.manufacturer_barcode || item.barcode || ""));
    setProdSymbology(String(d.barcode_symbology || "CODE128"));
    setProdCategoryId(item.category_id || "");
    setProdSubCategoryId(item.sub_category_id || "");
    setProdBrandId(item.brand_id || "");
    setProdUnitId(item.unit_id || "");
    setProdCost(item.cost_paise ? (item.cost_paise / 100).toFixed(2) : "0");
    setProdPrice(item.selling_price_paise != null ? (item.selling_price_paise / 100).toFixed(2) : "");
    const existingMrpStr =
      item.mrp_paise != null && item.mrp_paise > 0
        ? (item.mrp_paise / 100).toFixed(2)
        : item.selling_price_paise != null
          ? (item.selling_price_paise / 100).toFixed(2)
          : "";
    setProdMrp(existingMrpStr);
    setMrpManuallyEdited(
      Boolean(
        item.mrp_paise != null &&
          item.selling_price_paise != null &&
          item.mrp_paise > item.selling_price_paise,
      ),
    );
    setProdWholesale(item.wholesale_paise ? (item.wholesale_paise / 100).toFixed(2) : "");
    setProdMinPrice(item.min_price_paise ? (item.min_price_paise / 100).toFixed(2) : "");
    const gstPctStr = item.gst_bps ? String(item.gst_bps / 100) : "0";
    prodGstTouchedRef.current = true;
    setProdGst(gstPctStr);
    setProdCustomGstMode(
      !GST_STANDARD_SLABS.includes(gstPctStr as (typeof GST_STANDARD_SLABS)[number]),
    );
    setProdCess(
      item.cess_bps && item.cess_bps > 0
        ? String(Number((item.cess_bps / 100).toFixed(2)))
        : "",
    );
    setProdDiscountType(String(d.discount_type || "Fixed"));
    setProdDiscount(String(d.discount ?? "0"));
    setProdHsn(item.hsn_code && item.hsn_code !== "0000" ? item.hsn_code : "");
    setOpeningQtyByLoc({});
    setProdAlertQty(item.reorder_point || "5");
    setProdMaxStock(item.max_stock != null && String(item.max_stock).trim() !== "" ? String(item.max_stock) : "");
    setProdReorderQty(item.reorder_qty != null && String(item.reorder_qty).trim() !== "" ? String(item.reorder_qty) : "");
    setProdPreferredSupplierId(String(item.preferred_supplier_id || d.preferred_supplier_id || ""));

    const hydratedClass: InventoryClassification =
      String(item.inventory_classification || d.inventory_classification || "") === "company_perishable"
        ? "company_perishable"
        : "company_non_food";
    setInventoryClassification(hydratedClass);
    setInventoryType(
      (String(item.inventory_type || d.inventory_type || "finished_goods") as InventoryTypeOption) ||
        "finished_goods",
    );
    const ph0 = (d.pharmacy ?? {}) as Record<string, any>;
    setProdManufacturer(String(item.manufacturer || d.manufacturer || ph0.manufacturer || ""));
    setProdFssaiLicenseNo(String(item.fssai_license_no || d.fssai_license_no || ph0.drug_license_no || ""));
    setProdPackSize(String(item.pack_size || d.pack_size || ph0.pack_size || ""));
    setProdPackConfigUnits(String(item.pack_config_units || d.pack_config_units || ""));
    setProdPackagingType(String(item.packaging_type || d.packaging_type || ""));
    setProdProductForm(String(item.product_form || d.product_form || ""));
    setProdSellingFormat(String(item.selling_format || d.selling_format || "Pre-packed Unit"));
    setProdStorageType(String(item.storage_type || d.storage_type || "Ambient / Dry"));
    setProdShelfLifeValue(
      item.shelf_life_value != null
        ? String(item.shelf_life_value)
        : d.shelf_life_value != null
          ? String(d.shelf_life_value)
          : "",
    );
    const slUnit = String(item.shelf_life_unit || d.shelf_life_unit || "days").toLowerCase();
    setProdShelfLifeUnit(
      slUnit === "months" || slUnit === "years" ? slUnit : "days",
    );
    setProdBatchQty("");
    setShowEditAddVariants(false);
    setProdPoints(String(d.points ?? "0"));
    setProdWeight(String(d.weight || ""));
    setPluCode(String(item.plu_code || d.plu || ""));
    setMinWeightKg(String(d.min_weight_kg ?? "0.001"));
    setMaxWeightKg(String(d.max_weight_kg ?? "99"));
    setProdRack(String(d.rack_location || ""));
    setProdNote(String(d.description || d.note || ""));
    setProdImage(item.image || "");
    setProdGallery(Array.isArray(d.gallery) ? d.gallery : item.image ? [item.image] : []);
    setStatusActive((item.status ?? "active") === "active");
    setFeaturedProduct(Boolean(item.is_popular || d.is_popular || d.featured));
    setHideFromOnline(item.online_visible === false);
    setProdKioskVisible(item.kiosk_visible !== false);

    const fashionOn = Boolean(item.fashion_enabled || d.fashion_enabled || d.is_fashion_item);
    setFashionModeEnabled(fashionOn);
    setFashionGender((d.gender as "Man" | "Women" | "Kid" | "Unisex") || "Women");
    setFashionCategory(String(d.fashion_category || item.category || "Outerwear"));
    setFashionTryOnZone((d.tryon_category as "upper_body" | "lower_body" | "dress" | "outerwear") || "outerwear");
    setFashionSizes(Array.isArray(d.sizes) ? d.sizes : []);
    setFashionSizeGuideId(String(d.size_guide_id || ""));
    setFashionCustomSize("");
    setFashionColors(Array.isArray(d.colors) ? d.colors.join(", ") : String(d.colors || "Graphite, Ivory"));
    setFashionFabric(String(d.fabric || "100% Organic Cotton"));
    setFashionFitType(String(d.fit_type || "Regular Fit"));
    setFashionPattern(String(d.pattern || "Solid"));
    setFashionSleeveNeck(String(d.sleeve_neckline || "Full Sleeve / Collar"));
    setFashionCare(String(d.care_instructions || "Cold Machine Wash"));
    setFashionSeason(String(d.season_occasion || "All Season"));
    setFashionSizeGuide(String(d.size_guide_note || ""));
    setFashionCutoutUrl(fashionOn ? String(d.tryon_cutout_url || "") : "");

    const expiryOn = Boolean(
      item.enable_batch_tracking ||
        d.track_expiry ||
        d.pharmacy_batch_mode ||
        (normalizedType !== "Service" &&
          normalizedType !== "Combo" &&
          hydratedClass === "company_perishable"),
    );
    setTrackExpiry(expiryOn);
    const ph = (d.pharmacy ?? {}) as Record<string, any>;
    const firstBatch = Array.isArray(item.batches) && item.batches.length > 0 ? item.batches[0] : null;
    setPharmacyBatchNumber(String(firstBatch?.batch_number || ph.batch_number || ""));
    setPharmacyMfgDate(String(firstBatch?.manufacturing_date || ph.mfg_date || ""));
    setPharmacyExpDate(String(firstBatch?.expiry_date || ph.expiry_date || ""));
    setPharmacyComposition(String(ph.composition || ""));
    setPharmacySchedule(String(ph.schedule || "OTC"));
    setPharmacyDosageForm(String(ph.dosage_form || "Tablets"));
    setPharmacyPackSize(String(ph.pack_size || "10 Tablets / Strip"));
    setPharmacyManufacturer(String(ph.manufacturer || ""));
    setPharmacyDrugLicense(String(ph.drug_license_no || ""));
    setPharmacyStorageCondition(String(ph.storage_condition || "Room Temperature (< 25°C)"));
    setPharmacyRequiresRx(Boolean(ph.requires_prescription));
    setPharmacyIsNarcotic(Boolean(ph.is_narcotic));
    setShowPharmacyDetails(
      Boolean(
        ph.composition ||
          ph.manufacturer ||
          ph.drug_license_no ||
          ph.requires_prescription ||
          ph.is_narcotic ||
          (ph.schedule && ph.schedule !== "OTC"),
      ),
    );

    setProdIsReturnable(
      typeof item.is_returnable === "boolean" ? item.is_returnable : d.is_returnable !== false,
    );
    const existingWindow =
      item.return_window_days !== undefined ? item.return_window_days : d.return_window_days;
    setProdReturnWindowDays(
      existingWindow != null && Number(existingWindow) > 0 ? String(Math.round(Number(existingWindow))) : "",
    );

    setVariants([]);
    setComboSearchQuery("");
    setShowCodesAccordion(false);
    setShowAdvancedPricing(false);
    setShowMultiLocationStock(false);
    setShowFashionAttrs(false);
    const rawCombo = Array.isArray(d.combo_components) ? d.combo_components : [];
    setComboComponents(
      rawCombo
        .filter((c: any) => c && c.store_item_id)
        .map((c: any) => {
          const matched = items.find((it) => it.id === String(c.store_item_id));
          return {
            store_item_id: String(c.store_item_id),
            sku: String(c.sku || matched?.sku || ""),
            name: String(c.name || matched?.name || "Component"),
            qty: Math.max(0.01, Number(c.qty ?? c.quantity ?? 1) || 1),
            on_hand: matched ? Number(matched.on_hand || 0) : undefined,
            cost_paise: matched?.cost_paise ?? undefined,
            selling_price_paise: matched?.selling_price_paise ?? null,
            track_stock: matched ? matched.track_stock !== false : true,
            unit_short: matched?.unit_short ?? null,
            is_service: matched ? isServiceItem(matched) : false,
          };
        }),
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function cancelEditingProduct() {
    setEditingItem(null);
    resetProductStudioForm();
    hydratedEditIdRef.current = null;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.has("edit")) {
        params.delete("edit");
        const qs = params.toString();
        window.history.replaceState(null, "", qs ? `/products?${qs}` : "/products");
      }
    }
  }

  // Deep-link support: /products?edit=<id> opens the full-page product editor immediately
  useEffect(() => {
    if (typeof window === "undefined" || view !== "list" || items.length === 0) return;
    const editId = new URLSearchParams(window.location.search).get("edit")?.trim();
    if (!editId || hydratedEditIdRef.current === editId) return;
    const match = items.find((it) => it.id === editId);
    if (match) {
      hydratedEditIdRef.current = editId;
      startEditingProduct(match);
    }
  }, [items, view]);

  async function handleGenerateAiDescription() {
    const trimmedName = prodName.trim();
    if (!trimmedName) {
      notify("Enter a product name first so AI can generate a description.", "warning");
      prodNameInputRef.current?.focus();
      return;
    }

    const selectedCategoryName = fashionModeEnabled
      ? fashionCategory
      : parents.find((c) => c.id === prodCategoryId)?.name || undefined;
    const selectedSubcategoryName = fashionModeEnabled
      ? undefined
      : children.find((c) => c.id === prodSubCategoryId)?.name || undefined;
    const selectedBrandName = brands.find((b) => b.id === prodBrandId)?.name || undefined;
    const selectedUnitRow = units.find((u) => u.id === prodUnitId);
    const prodUnit = selectedUnitRow?.name || selectedUnitRow?.short_name || undefined;

    setGeneratingDescription(true);
    try {
      const res = await fetch("/api/v1/ai/generate-product-description", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          name: trimmedName,
          category: selectedCategoryName,
          subcategory: selectedSubcategoryName,
          brand: selectedBrandName,
          unit: prodUnit,
          selling_price: Number(prodPrice) || undefined,
          mrp: Number(prodMrp) || undefined,
          hsn_code: prodHsn.trim() || undefined,
          existing_description: prodNote.trim() || undefined,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: {
          description?: string;
          credits_left?: number | null;
          credits_used?: number;
        };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok || !body?.data?.description) {
        notify(
          body?.error?.message ??
            body?.message ??
            "Could not generate AI product description.",
          "error",
        );
        return;
      }

      setProdNote(body.data.description);
      if (typeof body.data.credits_left === "number") {
        setAiStatus((prev) => ({
          ...prev,
          creditsLeft: body.data!.credits_left!,
          unlimited: isUnlimitedAiCredits(body.data!.credits_left),
        }));
      }
      notify(
        aiStatus.unlimited || isUnlimitedAiCredits(body.data.credits_left)
          ? "AI description generated."
          : "AI description generated (1 credit used).",
        "ok",
      );
    } catch {
      notify("Network error while generating AI product description.", "error");
    } finally {
      setGeneratingDescription(false);
    }
  }

  async function handleSaveProduct(e: FormEvent) {
    e.preventDefault();
    const shouldAddAnother = saveAndAddAnotherRef.current;
    saveAndAddAnotherRef.current = false;
    if (savingProduct) return;

    if (!prodName.trim()) {
      notify.error("Enter a Product Name.");
      prodNameInputRef.current?.focus();
      return;
    }

    if (!prodSku.trim()) {
      setShowCodesAccordion(true);
      notify.error("Enter or generate an Internal SKU.");
      return;
    }

    const isVariableCreate = prodType === "Variable" && !editingItem;
    const isEditAddingVariants = Boolean(editingItem && variants.length > 0);
    const hasVariantsToSubmit = isVariableCreate || isEditAddingVariants;

    if (prodType === "Combo") {
      if (comboComponents.length === 0) {
        notify.error("Add at least one item to your Combo / Bundle.");
        return;
      }
      const badComp = comboComponents.find((c) => !Number.isFinite(c.qty) || c.qty <= 0);
      if (badComp) {
        notify.error(`Enter a valid quantity (> 0) for "${badComp.name}".`);
        return;
      }
    }

    if (hasVariantsToSubmit) {
      if (isVariableCreate && variants.length === 0) {
        notify.error("Add at least one variant to your Variable product (or switch to Standard).");
        return;
      }
      const seenSkus = new Set<string>();
      for (const v of variants) {
        if (!v.name.trim()) {
          notify.error("Every variant must have a name (e.g. 500g, 1 kg, Medium).");
          return;
        }
        const vSkuNorm = v.sku.trim().toLowerCase();
        if (!vSkuNorm) {
          notify.error(`Variant "${v.name}" is missing an SKU.`);
          return;
        }
        if (seenSkus.has(vSkuNorm)) {
          notify.error(`Duplicate variant SKU "${v.sku.trim()}". Every variant needs a unique SKU.`);
          return;
        }
        seenSkus.add(vSkuNorm);
        const vPrice = Number(v.price || prodPrice || 0);
        if (!Number.isFinite(vPrice) || vPrice <= 0) {
          notify.error(`Enter a valid Selling Price (> ₹0) for variant "${v.name}".`);
          return;
        }
        if (v.mrp && v.mrp.trim() !== "" && Number(v.mrp) < vPrice) {
          notify.error(`MRP cannot be lower than Selling Price for variant "${v.name}".`);
          return;
        }
      }
    }

    const fallbackVariantPrice = isVariableCreate && variants.length > 0
      ? Number(variants[0].price || 0)
      : 0;
    const fallbackVariantMrp = isVariableCreate && variants.length > 0
      ? Number(variants[0].mrp || variants[0].price || 0)
      : 0;
    const fallbackVariantCost = isVariableCreate && variants.length > 0
      ? Number(variants[0].cost || 0)
      : 0;

    const priceNum = Number(prodPrice || 0) > 0 ? Number(prodPrice) : fallbackVariantPrice;
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      notify.error("Enter a valid Selling Price greater than ₹0.");
      return;
    }

    const hasMrp = prodMrp.trim() !== "";
    const mrpNum = hasMrp ? Number(prodMrp) : (fallbackVariantMrp > priceNum ? fallbackVariantMrp : priceNum);
    if (hasMrp && (!Number.isFinite(mrpNum) || mrpNum < priceNum)) {
      notify.error("MRP cannot be lower than Selling Price.");
      return;
    }

    const resolvedPlu = prodType === "Weighted" ? (pluCode.trim() || suggestNextPlu()) : "";
    if (prodType === "Weighted" && !/^\d{3,6}$/.test(resolvedPlu)) {
      notify.error("Weighing scale PLU code must be 3 to 6 numeric digits (e.g. 101).");
      return;
    }

    const pricePaise = Math.round(priceNum * 100);
    const mrpPaise = Math.round(mrpNum * 100);
    const costPaise = Math.round(Number(prodCost || fallbackVariantCost || 0) * 100);
    const primaryImage = prodImage || prodGallery[0] || null;
    const resolvedFashionCatId =
      prodCategoryId ||
      (fashionModeEnabled
        ? (categories.find((c) => !c.parent_id && c.name.toLowerCase() === fashionCategory.toLowerCase())?.id ?? null)
        : null);

    const parsedReturnWindowRaw =
      prodReturnWindowDays.trim() === "" ? null : Math.round(Number(prodReturnWindowDays));
    const parsedReturnWindow =
      prodIsReturnable &&
      parsedReturnWindowRaw !== null &&
      Number.isFinite(parsedReturnWindowRaw) &&
      parsedReturnWindowRaw >= 1
        ? Math.min(90, parsedReturnWindowRaw)
        : null;

    const effectiveTrackExpiry = isPhysicalStockType && trackExpiry;

    const normalizedStorageType = prodStorageType.trim().toLowerCase();
    const isColdChainStorage =
      ["chilled", "frozen", "cold_chain"].includes(normalizedStorageType) ||
      normalizedStorageType.includes("chilled") ||
      normalizedStorageType.includes("frozen") ||
      normalizedStorageType.includes("cold_chain") ||
      normalizedStorageType.includes("cold chain");
    const autoDerivedClassification: InventoryClassification =
      effectiveTrackExpiry ||
      prodShelfLifeValue.trim() !== "" ||
      prodFssaiLicenseNo.trim() !== "" ||
      isColdChainStorage
        ? "company_perishable"
        : "company_non_food";
    const derivedClassification: InventoryClassification =
      editingItem && !isPhysicalStockType && autoDerivedClassification === "company_non_food"
        ? inventoryClassification
        : autoDerivedClassification;

    // Atomic opening_allocations for Standard / Weighted (Create mode only)
    const singleAllocations: OpeningAllocationInput[] =
      !editingItem && (prodType === "Single" || prodType === "Weighted")
        ? Object.entries(openingQtyByLoc)
            .map(([locId, rawQty]) => {
              const qty = Number(rawQty);
              if (!Number.isFinite(qty) || qty <= 0) return null;
              const alloc: OpeningAllocationInput = { store_id: locId, qty };
              if (pharmacyBatchNumber.trim()) {
                alloc.batch_number = pharmacyBatchNumber.trim();
              }
              if (pharmacyMfgDate) {
                alloc.manufacturing_date = pharmacyMfgDate;
              }
              if (pharmacyExpDate) {
                alloc.expiry_date = pharmacyExpDate;
              }
              return alloc;
            })
            .filter((x): x is OpeningAllocationInput => x !== null)
        : [];

    const primaryRetailOpeningQty =
      !editingItem &&
      (prodType === "Single" || prodType === "Weighted") &&
      primaryRetailStoreId
        ? Math.max(0, Number(openingQtyByLoc[primaryRetailStoreId] || 0) || 0)
        : 0;

    // Atomic variants payload with per-variant barcode + manufacturing_date + opening_allocations (Create & Edit!)
    const mappedVariants = hasVariantsToSubmit
      ? variants.map((v) => {
          const vSellingPaise = Math.round(Number(v.price || prodPrice || 0) * 100);
          const vMrpPaise = Math.round(
            Number(v.mrp || v.price || prodMrp || prodPrice || 0) * 100,
          );
          const vCostPaise = Math.round(Number(v.cost || prodCost || 0) * 100);
          const vBatchNum = v.batch_number.trim() || pharmacyBatchNumber.trim() || undefined;
          const vMfgDate = v.manufacturing_date || pharmacyMfgDate || undefined;
          const vExpDate = v.expiry_date || pharmacyExpDate || undefined;
          const vAllocations: OpeningAllocationInput[] = Object.entries(v.qty_by_loc)
            .map(([locId, rawQty]) => {
              const qty = Number(rawQty);
              if (!Number.isFinite(qty) || qty <= 0) return null;
              const alloc: OpeningAllocationInput = { store_id: locId, qty };
              if (vBatchNum) alloc.batch_number = vBatchNum;
              if (vMfgDate) alloc.manufacturing_date = vMfgDate;
              if (vExpDate) alloc.expiry_date = vExpDate;
              return alloc;
            })
            .filter((x): x is OpeningAllocationInput => x !== null);
          const vPrimaryRetailQty = primaryRetailStoreId
            ? Math.max(0, Number(v.qty_by_loc[primaryRetailStoreId] || 0) || 0)
            : 0;
          return {
            name: v.name.trim(),
            sku: v.sku.trim() || randomCode("VAR"),
            barcode: v.barcode.trim() || undefined,
            cost_paise: vCostPaise,
            selling_price_paise: vSellingPaise,
            mrp_paise: Math.max(vSellingPaise, vMrpPaise),
            attributes:
              v.attributes && Object.keys(v.attributes).length > 0
                ? v.attributes
                : undefined,
            opening_stock: vPrimaryRetailQty,
            opening_qty: vPrimaryRetailQty,
            batch_number: vBatchNum,
            manufacturing_date: vMfgDate,
            expiry_date: vExpDate,
            opening_allocations: vAllocations,
          };
        })
      : undefined;

    const parsedMaxStock =
      prodMaxStock.trim() !== "" && Number.isFinite(Number(prodMaxStock))
        ? Math.max(0, Number(prodMaxStock))
        : null;
    const parsedReorderQty =
      prodReorderQty.trim() !== "" && Number.isFinite(Number(prodReorderQty))
        ? Math.max(0, Number(prodReorderQty))
        : null;
    const parsedShelfLifeVal =
      prodShelfLifeValue.trim() !== "" &&
      Number.isFinite(Number(prodShelfLifeValue)) &&
      Number(prodShelfLifeValue) >= 1
        ? Math.round(Number(prodShelfLifeValue))
        : null;
    const parsedBatchQty =
      editingItem &&
      prodBatchQty.trim() !== "" &&
      Number.isFinite(Number(prodBatchQty)) &&
      Number(prodBatchQty) >= 0
        ? Number(prodBatchQty)
        : undefined;
    // Strip removed dead UI-only keys from existing details when editing
    const baseExistingDetails: Record<string, unknown> = { ...(editingItem?.details ?? {}) };
    delete baseExistingDetails.always_in_stock;
    delete baseExistingDetails.not_for_sale;
    delete baseExistingDetails.pre_order;
    delete baseExistingDetails.warranty;
    delete baseExistingDetails.sale_unit_id;
    delete baseExistingDetails.purchase_unit_id;
    delete baseExistingDetails.tax_type;
    delete baseExistingDetails.is_subscribable;
    delete baseExistingDetails.subscription_discount_bps;
    delete baseExistingDetails.subscription_frequencies;

    const payload = {
      name: prodName.trim(),
      sku: prodSku.trim(),
      selling_price_paise: pricePaise,
      mrp_paise: mrpPaise,
      effective_from: priceEffectiveFrom || null,
      cost_paise: costPaise,
      gst_bps: Math.round(Math.min(40, Math.max(0, Number(prodGst || 0) || 0)) * 100),
      cess_bps: Math.round(Math.min(100, Math.max(0, Number(prodCess || 0) || 0)) * 100),
      hsn_code: prodHsn.trim() || null,
      barcode: isVariableCreate ? undefined : (prodBarcode.trim() || prodSku.trim()),
      barcode_symbology: prodSymbology,
      sold_by: soldBy,
      plu_code: prodType === "Weighted" ? resolvedPlu : undefined,
      opening_qty:
        !editingItem && (prodType === "Single" || prodType === "Weighted")
          ? primaryRetailOpeningQty
          : 0,
      opening_allocations:
        !editingItem && (prodType === "Single" || prodType === "Weighted") && singleAllocations.length > 0
          ? singleAllocations
          : undefined,
      batch_number: pharmacyBatchNumber.trim() || null,
      manufacturing_date: pharmacyMfgDate || null,
      expiry_date: pharmacyExpDate || null,
      ...(parsedBatchQty !== undefined ? { batch_qty: parsedBatchQty } : {}),
      inventory_classification: derivedClassification,
      inventory_type: prodType === "Service" ? "service" : inventoryType,
      manufacturer: prodManufacturer.trim() || null,
      fssai_license_no: prodFssaiLicenseNo.trim() || null,
      pack_size: prodPackSize.trim() || null,
      pack_config_units: prodPackConfigUnits.trim() || null,
      packaging_type: prodPackagingType || null,
      product_form: prodProductForm || null,
      selling_format: prodSellingFormat || null,
      shelf_life_value: parsedShelfLifeVal,
      shelf_life_unit: parsedShelfLifeVal !== null ? prodShelfLifeUnit : null,
      storage_type: prodStorageType || null,
      preferred_supplier_id: prodPreferredSupplierId || null,
      category_id: resolvedFashionCatId,
      sub_category_id: prodSubCategoryId || null,
      brand_id: prodBrandId || null,
      unit_id: prodUnitId || null,
      reorder_point: prodType === "Service" || prodType === "Combo" ? 0 : Number(prodAlertQty || 0),
      max_stock: prodType === "Service" || prodType === "Combo" ? null : parsedMaxStock,
      reorder_qty: prodType === "Service" || prodType === "Combo" ? null : parsedReorderQty,
      online_visible: !hideFromOnline,
      is_returnable: prodIsReturnable,
      return_window_days: parsedReturnWindow,
      kiosk_visible: prodKioskVisible,
      is_popular: featuredProduct,
      fashion_enabled: fashionModeEnabled,
      size_guide_id: fashionModeEnabled ? (fashionSizeGuideId || null) : null,
      track_stock: prodType !== "Service",
      track_expiry: effectiveTrackExpiry,
      enable_batch_tracking: effectiveTrackExpiry,
      status: statusActive ? "active" : "inactive",
      image: primaryImage,
      variants: mappedVariants,
      details: {
        ...baseExistingDetails,
        type: prodType,
        inventory_classification: derivedClassification,
        inventory_type: prodType === "Service" ? "service" : inventoryType,
        manufacturer: prodManufacturer.trim() || null,
        fssai_license_no: prodFssaiLicenseNo.trim() || null,
        pack_size: prodPackSize.trim() || null,
        pack_config_units: prodPackConfigUnits.trim() || null,
        packaging_type: prodPackagingType || null,
        product_form: prodProductForm || null,
        selling_format: prodSellingFormat || null,
        shelf_life_value: parsedShelfLifeVal,
        shelf_life_unit: parsedShelfLifeVal !== null ? prodShelfLifeUnit : null,
        storage_type: prodStorageType || null,
        preferred_supplier_id: prodPreferredSupplierId || null,
        barcode_symbology: prodSymbology,
        barcode: prodSymbology,
        predefined_barcode: isVariableCreate ? "" : prodBarcode.trim(),
        wholesale_paise: Math.round(Number(prodWholesale || 0) * 100),
        min_price_paise: Math.round(Number(prodMinPrice || 0) * 100),
        discount_type: prodDiscountType,
        discount: Number(prodDiscount || 0),
        points: Number(prodPoints || 0),
        weight: prodWeight,
        sold_by: soldBy,
        plu: prodType === "Weighted" ? resolvedPlu : "",
        min_weight_kg: prodType === "Weighted" ? Number(minWeightKg || 0) : undefined,
        max_weight_kg: prodType === "Weighted" ? Number(maxWeightKg || 0) : undefined,
        rack_location: prodRack,
        combo_components:
          prodType === "Combo"
            ? comboComponents.map((c) => ({
                store_item_id: c.store_item_id,
                sku: c.sku,
                name: c.name,
                qty: Number(c.qty),
              }))
            : undefined,
        track_expiry: effectiveTrackExpiry,
        pharmacy_batch_mode: effectiveTrackExpiry,
        pharmacy: effectiveTrackExpiry || showPharmacyDetails
          ? {
              batch_number: pharmacyBatchNumber.trim(),
              mfg_date: pharmacyMfgDate,
              expiry_date: pharmacyExpDate,
              composition: pharmacyComposition.trim(),
              schedule: pharmacySchedule,
              dosage_form: pharmacyDosageForm,
              pack_size: prodPackSize.trim() || pharmacyPackSize.trim(),
              manufacturer: prodManufacturer.trim() || pharmacyManufacturer.trim(),
              drug_license_no: prodFssaiLicenseNo.trim() || pharmacyDrugLicense.trim(),
              storage_condition: prodStorageType || pharmacyStorageCondition,
              requires_prescription: pharmacyRequiresRx,
              is_narcotic: pharmacyIsNarcotic,
            }
          : null,
        featured: featuredProduct,
        is_returnable: prodIsReturnable,
        return_window_days: parsedReturnWindow,
        gallery: prodGallery,
        description: prodNote,
        note: prodNote,
        fashion_enabled: fashionModeEnabled,
        size_guide_id: fashionModeEnabled ? (fashionSizeGuideId || null) : null,
        is_fashion_item: fashionModeEnabled,
        tryon_enabled: fashionModeEnabled,
        gender: fashionModeEnabled ? fashionGender : undefined,
        fashion_category: fashionModeEnabled ? fashionCategory : undefined,
        tryon_category: fashionModeEnabled ? fashionTryOnZone : undefined,
        sizes: fashionModeEnabled ? fashionSizes : undefined,
        colors: fashionModeEnabled
          ? fashionColors
              .split(",")
              .map((c) => c.trim())
              .filter(Boolean)
          : undefined,
        fabric: fashionModeEnabled ? fashionFabric.trim() : undefined,
        fit_type: fashionModeEnabled ? fashionFitType.trim() : undefined,
        pattern: fashionModeEnabled ? fashionPattern.trim() : undefined,
        sleeve_neckline: fashionModeEnabled ? fashionSleeveNeck.trim() : undefined,
        care_instructions: fashionModeEnabled ? fashionCare.trim() : undefined,
        season_occasion: fashionModeEnabled ? fashionSeason.trim() : undefined,
        size_guide_note: fashionModeEnabled ? fashionSizeGuide.trim() : undefined,
        tryon_cutout_url: fashionModeEnabled ? (fashionCutoutUrl.trim() || primaryImage) : undefined,
      },
    };

    setSavingProduct(true);
    try {
      const saved = editingItem
        ? await send(`/api/v1/catalog/own/products/${editingItem.id}`, payload, "PATCH")
        : await send("/api/v1/catalog/own/products", payload, "POST", { silent: true });

      if (saved) {
        const savedEntityId =
          editingItem?.id ??
          (saved && typeof saved === "object" && "id" in saved && typeof (saved as { id?: unknown }).id === "string"
            ? (saved as { id: string }).id
            : null);
        if (savedEntityId && pendingAiMediaRef.current.size > 0) {
          const activeUrls = new Set([prodImage, ...prodGallery].filter(Boolean));
          const mediaIdsToApply: string[] = [];
          for (const [url, mediaId] of pendingAiMediaRef.current.entries()) {
            if (activeUrls.has(url)) mediaIdsToApply.push(mediaId);
          }
          if (mediaIdsToApply.length > 0) {
            void Promise.all(
              mediaIdsToApply.map((mediaId) =>
                fetch(`/api/v1/ai/generate-image/${encodeURIComponent(mediaId)}/apply`, {
                  method: "POST",
                  credentials: "include",
                  headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                    "X-XSRF-TOKEN": token(),
                  },
                  body: JSON.stringify({ entity_id: savedEntityId }),
                }).catch(() => {}),
              ),
            );
          }
          pendingAiMediaRef.current.clear();
        }
        const savedName = prodName.trim();
        if (editingItem) {
          cancelEditingProduct();
        } else if (shouldAddAnother) {
          notify(`Saved "${savedName}" — ready for the next product.`, "ok");
          resetProductStudioForm({ keepContext: true });
          window.scrollTo({ top: 0, behavior: "smooth" });
          window.setTimeout(() => prodNameInputRef.current?.focus(), 80);
        } else {
          if (isVariableCreate && mappedVariants) {
            notify(
              `Saved "${savedName}" with ${mappedVariants.length} ${mappedVariants.length === 1 ? "variant" : "variants"}.`,
              "ok",
            );
          } else if (singleAllocations.length > 0) {
            notify(
              `Saved "${savedName}" with opening stock across ${singleAllocations.length} ${singleAllocations.length === 1 ? "location" : "locations"}.`,
              "ok",
            );
          } else {
            notify(`Saved "${savedName}" successfully.`, "ok");
          }
          resetProductStudioForm();
        }
      }
    } finally {
      setSavingProduct(false);
    }
  }

  const parents = useMemo(() => categories.filter((row) => !row.parent_id), [categories]);
  const children = useMemo(() => categories.filter((row) => Boolean(row.parent_id)), [categories]);
  const filteredSubCategories = useMemo(() => {
    if (!prodCategoryId) return children;
    return children.filter((row) => row.parent_id === prodCategoryId);
  }, [children, prodCategoryId]);

  const availableCount = useMemo(
    () => items.filter((item) => item.is_available !== false).length,
    [items],
  );
  const unavailableCount = useMemo(
    () => items.filter((item) => item.is_available === false).length,
    [items],
  );

  // Deep-link support: /products?category=...&category_id=... pre-selects the category filter dropdown
  useEffect(() => {
    if (typeof window === "undefined" || view !== "list" || hydratedCategoryFilterRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const rawCatId = params.get("category_id")?.trim() ?? "";
    const rawCatName = params.get("category")?.trim() ?? "";
    if (!rawCatId && !rawCatName) {
      hydratedCategoryFilterRef.current = true;
      return;
    }
    if (rawCatName === "__uncategorized__" || rawCatId === "__uncategorized__") {
      hydratedCategoryFilterRef.current = true;
      setCategoryFilter("__uncategorized__");
      return;
    }
    if (parents.length > 0) {
      const byId = rawCatId ? parents.find((c) => c.id === rawCatId) : undefined;
      const byName = rawCatName
        ? parents.find((c) => c.name.toLowerCase() === rawCatName.toLowerCase())
        : undefined;
      const matched = byId ?? byName;
      hydratedCategoryFilterRef.current = true;
      if (matched) {
        setCategoryFilter(matched.name);
      } else if (rawCatName) {
        setCategoryFilter(rawCatName);
      } else if (rawCatId) {
        setCategoryFilter(rawCatId);
      }
    } else if (rawCatName) {
      setCategoryFilter(rawCatName);
    }
  }, [view, parents]);

  // Deep-link support: /products/create?category_id=... pre-selects the category in Add Product
  useEffect(() => {
    if (view !== "create" || editingItem) return;
    const urlCatId =
      initialCategoryId?.trim() ||
      (typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("category_id")?.trim() ?? ""
        : "");
    if (!urlCatId || hydratedCreateCategoryRef.current === urlCatId) return;
    if (parents.length > 0) {
      const matched = parents.find((c) => c.id === urlCatId);
      if (matched) {
        hydratedCreateCategoryRef.current = urlCatId;
        setProdCategoryId(matched.id);
        setProdSubCategoryId("");
      }
    } else {
      setProdCategoryId(urlCatId);
    }
  }, [view, editingItem, initialCategoryId, parents]);

  const shown = useMemo(() => {
    return items.filter((item) => {
      const isAvail = item.is_available !== false;
      if (availabilityFilter === "available" && !isAvail) return false;
      if (availabilityFilter === "unavailable" && isAvail) return false;
      const matchName = item.name.toLowerCase().includes(query.toLowerCase());
      const matchCode = item.sku.toLowerCase().includes(codeQuery.toLowerCase());
      const matchCat =
        !categoryFilter ||
        (categoryFilter === "__uncategorized__"
          ? !item.category_id && !item.category
          : item.category === categoryFilter || item.category_id === categoryFilter);
      const matchBrand = !brandFilter || item.brand === brandFilter || item.brand_id === brandFilter;
      const qty = Number(item.on_hand || 0);
      const reorder = Number(item.reorder_point || 0);
      if (stockFilter === "in" && qty <= 0) return false;
      if (stockFilter === "low" && (qty <= 0 || qty > Math.max(reorder, 5))) return false;
      if (stockFilter === "out" && qty > 0) return false;
      return matchName && matchCode && matchCat && matchBrand;
    });
  }, [items, query, codeQuery, categoryFilter, brandFilter, stockFilter, availabilityFilter]);

  useEffect(() => {
    setProductsPage(1);
  }, [query, codeQuery, categoryFilter, brandFilter, stockFilter, availabilityFilter, productsPerPage]);

  const safeProductsPage = Math.min(productsPage, Math.max(1, Math.ceil(shown.length / productsPerPage)));
  const paginatedShown = useMemo(() => {
    const start = (safeProductsPage - 1) * productsPerPage;
    return shown.slice(start, start + productsPerPage);
  }, [shown, safeProductsPage, productsPerPage]);

  const filteredCategoriesView = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    return parents.filter((cat) => {
      const matchQ =
        !q ||
        cat.name.toLowerCase().includes(q) ||
        (cat.code ?? "").toLowerCase().includes(q) ||
        (cat.description ?? "").toLowerCase().includes(q);
      const avail = isCategoryAvailable(cat);
      const matchS =
        catStatusFilter === "all" ||
        (catStatusFilter === "active" ? avail : !avail);
      return matchQ && matchS;
    });
  }, [parents, catQuery, catStatusFilter]);

  const filteredSubCategoriesView = useMemo(() => {
    const q = subCatQuery.trim().toLowerCase();
    return children.filter((sub) => {
      const matchQ =
        !q ||
        sub.name.toLowerCase().includes(q) ||
        (sub.code ?? "").toLowerCase().includes(q) ||
        (sub.description ?? "").toLowerCase().includes(q);
      const matchParent = !subCatParentFilter || sub.parent_id === subCatParentFilter;
      return matchQ && matchParent;
    });
  }, [children, subCatQuery, subCatParentFilter]);

  const filteredBrandsView = useMemo(() => {
    const q = brandQuery.trim().toLowerCase();
    return brands.filter((b) => {
      const matchQ =
        !q ||
        b.name.toLowerCase().includes(q) ||
        (b.code ?? "").toLowerCase().includes(q) ||
        (b.description ?? "").toLowerCase().includes(q);
      const matchS =
        brandStatusFilter === "all" ||
        (brandStatusFilter === "featured" ? Boolean(b.is_featured) : isBrandAvailable(b));
      return matchQ && matchS;
    });
  }, [brands, brandQuery, brandStatusFilter]);

  const filteredUnitsView = useMemo(() => {
    const q = unitQuery.trim().toLowerCase();
    return units.filter((u) => {
      const matchQ = !q || u.name.toLowerCase().includes(q) || (u.short_name ?? "").toLowerCase().includes(q);
      const matchF =
        unitFilter === "all" ||
        (unitFilter === "base" ? !u.base_unit_id : Boolean(u.allow_decimal));
      return matchQ && matchF;
    });
  }, [units, unitQuery, unitFilter]);

  const liveCostNum = Number(prodCost || 0);
  const livePriceNum = Number(prodPrice || 0);
  const liveMrpNum = Number(prodMrp || 0);
  const hasLiveCostInput = prodCost.trim() !== "" && Number.isFinite(liveCostNum);
  const liveProfit =
    livePriceNum > 0 && hasLiveCostInput ? livePriceNum - liveCostNum : null;
  const liveMarginPct =
    livePriceNum > 0 && hasLiveCostInput
      ? ((livePriceNum - liveCostNum) / livePriceNum) * 100
      : null;
  const liveSavingsPct =
    liveMrpNum > livePriceNum && livePriceNum > 0
      ? Math.round(((liveMrpNum - livePriceNum) / liveMrpNum) * 100)
      : null;

  const meta = viewMeta[view] ?? viewMeta.list;
  const isStudioMode = view === "create" || Boolean(editingItem);

  return (
    <div className="space-y-6 pb-12">
      {workspaceError ? (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <div className="flex items-center gap-2.5">
            <AlertCircle size={16} className="shrink-0" />
            <span>{workspaceError.message}</span>
          </div>
          {workspaceError.canRetry ? (
            <button
              type="button"
              onClick={() => void initSession()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-[12px] font-semibold text-rose-700 transition hover:bg-rose-50 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
            >
              <RefreshCw size={13} />
              Retry
            </button>
          ) : null}
        </div>
      ) : null}
      {isStudioMode ? null : !editingItem &&
      (view === "opening" ||
        view === "labels" ||
        view === "categories" ||
        view === "subcategories" ||
        view === "brands" ||
        view === "units") ? (
        <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:flex-row lg:items-center lg:justify-between no-print">
          <div className="flex items-start gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-xs">
              {view === "opening" ? (
                <Boxes size={21} />
              ) : view === "labels" ? (
                <Printer size={21} />
              ) : view === "categories" ? (
                <FolderTree size={21} />
              ) : view === "subcategories" ? (
                <Layers size={21} />
              ) : view === "brands" ? (
                <Tag size={21} />
              ) : (
                <Scale size={21} />
              )}
            </div>
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">{meta.title}</h1>
              <p className="mt-0.5 max-w-2xl text-[13px] text-muted">{meta.description}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {view === "opening" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <Boxes size={12} className="text-muted" />
                      {items.length} {items.length === 1 ? "product" : "products"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700">
                      <Package size={12} />
                      {items.filter((i) => Number(i.on_hand || 0) > 0).length} in stock
                    </span>
                  </>
                ) : view === "labels" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <Tag size={12} className="text-muted" />
                      {labels.length} {labels.length === 1 ? "product" : "products"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700">
                      <Printer size={12} />
                      {labels.length * labelCopies} labels queued
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-[12px] font-medium text-orange-700">
                      <Barcode size={12} />
                      Size: {labelSize}
                    </span>
                  </>
                ) : view === "categories" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <FolderTree size={12} className="text-muted" />
                      {parents.length} categories
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <CheckCircle2 size={12} />
                      {parents.filter((c) => isCategoryAvailable(c)).length} available
                    </span>
                  </>
                ) : view === "subcategories" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <Layers size={12} className="text-muted" />
                      {children.length} sub-categories
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <CheckCircle2 size={12} />
                      {children.filter((c) => isCategoryAvailable(c)).length} available
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <FolderTree size={12} className="text-muted" />
                      {parents.length} parent groups
                    </span>
                  </>
                ) : view === "brands" ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <Tag size={12} className="text-muted" />
                      {brands.length} brands
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <CheckCircle2 size={12} />
                      {brands.filter((b) => isBrandAvailable(b)).length} available
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[12px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                      <Star size={12} />
                      {brands.filter((b) => Boolean(b.is_featured)).length} featured
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                      <Scale size={12} className="text-muted" />
                      {units.length} units
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700">
                      <Check size={12} />
                      {units.filter((u) => Boolean(u.allow_decimal)).length} decimal enabled
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href="/products"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Boxes size={14} className="text-muted" />
              All Products ({items.length})
            </Link>
            {view === "categories" ? (
              <>
                {onOpenCategoryImport ? (
                  <button
                    type="button"
                    onClick={onOpenCategoryImport}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
                  >
                    <Upload size={14} className="text-muted" />
                    Bulk Import
                  </button>
                ) : null}
                <Link
                  href="/products/categories/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  <Plus size={15} />
                  Add category
                </Link>
              </>
            ) : view === "subcategories" ? (
              <Link
                href="/products/subcategories/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Add sub-category
              </Link>
            ) : view === "brands" ? (
              <Link
                href="/products/brands/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Add brand
              </Link>
            ) : view === "units" ? (
              <Link
                href="/products/units/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Add unit
              </Link>
            ) : (
              <Link
                href="/products/create"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Create Product
              </Link>
            )}
          </div>
        </div>
      ) : (
        <PageHeader
          title={meta.title}
          description={meta.description}
          aside={
            <div className="flex flex-wrap items-center gap-2">
              {view !== "list" ? (
                <Link
                  href="/products"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink transition hover:bg-bg"
                >
                  <Boxes size={14} />
                  All Products ({items.length})
                </Link>
              ) : null}
              <Link
                href="/products/create"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Create Product
              </Link>
            </div>
          }
        />
      )}

      {/* =====================================================================
          VIEW 1: CREATE / FULL-PAGE EDIT PRODUCT STUDIO
         ===================================================================== */}
      {view === "create" || editingItem ? (() => {
        const selectedCategoryName = fashionModeEnabled
          ? fashionCategory
          : parents.find((c) => c.id === prodCategoryId)?.name ?? "";
        const selectedBrandName = brands.find((b) => b.id === prodBrandId)?.name ?? "";
        const selectedUnitRow = units.find((u) => u.id === prodUnitId);
        const activeUnitShort =
          prodType === "Weighted"
            ? "kg"
            : selectedUnitRow?.short_name || selectedUnitRow?.name || "units";

        const productTypeOptions: Array<{
          value: RetailProductType;
          label: string;
          explainer: string;
          Icon: typeof Package;
        }> = [
          {
            value: "Single",
            label: "Standard",
            explainer:
              "Single sellable item with its own SKU, barcode, pricing, and store inventory.",
            Icon: Package,
          },
          {
            value: "Variable",
            label: "Variable",
            explainer:
              "Sell one product in multiple sizes, packs, or colors — each with its own SKU, price, and stock.",
            Icon: Layers,
          },
          {
            value: "Weighted",
            label: "Weighted / Loose",
            explainer:
              "Priced per kg and linked to your weighing scale PLU code for instant scale-label checkout.",
            Icon: Scale,
          },
          {
            value: "Combo",
            label: "Combo / Bundle",
            explainer:
              "Combine existing store products into a value pack — component stock deducts automatically on every sale.",
            Icon: Boxes,
          },
          {
            value: "Service",
            label: "Service",
            explainer:
              "Non-physical service, delivery, or labor charge — no inventory tracking or low-stock alerts.",
            Icon: Briefcase,
          },
        ];

        const activeTypeMeta =
          productTypeOptions.find((t) => t.value === prodType) ?? productTypeOptions[0];
        const ActiveTypeIcon = activeTypeMeta.Icon;

        // Primary retail store + multi-location totals for smart Opening Stock
        const primaryLocation =
          effectiveStockLocations.find((l) => l.id === primaryRetailStoreId) ??
          effectiveStockLocations[0] ??
          null;
        const otherLocationCount = primaryLocation
          ? effectiveStockLocations.filter((l) => l.id !== primaryLocation.id).length
          : 0;
        let totalRetailOpeningQty = 0;
        let totalWarehouseOpeningQty = 0;
        let otherLocationsQty = 0;
        for (const loc of effectiveStockLocations) {
          const q = Number(openingQtyByLoc[loc.id] ?? 0);
          if (!Number.isFinite(q) || q <= 0) continue;
          if (loc.kind === "warehouse") totalWarehouseOpeningQty += q;
          else totalRetailOpeningQty += q;
          if (primaryLocation && loc.id !== primaryLocation.id) {
            otherLocationsQty += q;
          }
        }
        const totalOpeningQty = totalRetailOpeningQty + totalWarehouseOpeningQty;
        const showWarehouseOnlyBanner =
          totalWarehouseOpeningQty > 0 && totalRetailOpeningQty === 0;

        // Summary chips for collapsed Advanced Pricing accordion
        const advancedSummaryChips: string[] = [];
        if (prodHsn.trim()) advancedSummaryChips.push(`HSN ${prodHsn.trim()}`);
        if (Number(prodWholesale) > 0) advancedSummaryChips.push(`Wholesale ₹${prodWholesale}`);
        if (Number(prodMinPrice) > 0) advancedSummaryChips.push(`Min ₹${prodMinPrice}`);
        if (Number(prodDiscount) > 0) {
          advancedSummaryChips.push(
            prodDiscountType === "Percentage" ? `${prodDiscount}% disc` : `₹${prodDiscount} disc`,
          );
        }
        if (priceEffectiveFrom) advancedSummaryChips.push("Scheduled");
        if (Number(prodPoints) > 0) advancedSummaryChips.push(`${prodPoints} pts`);

        // Fashion size guide helper
        const activeGuide = sizeGuides.find((g) => g.id === fashionSizeGuideId) ?? null;
        const guideSizes = activeGuide
          ? activeGuide.rows.map((r) => String(r[0] ?? "").trim()).filter(Boolean)
          : [];
        const availableSizes = Array.from(new Set([...guideSizes, ...fashionSizes]));
        const parsedColors = fashionColors
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        const expectedVariantCount =
          fashionSizes.length > 0 && parsedColors.length > 0
            ? fashionSizes.length * parsedColors.length
            : fashionSizes.length > 0
              ? fashionSizes.length
              : parsedColors.length;

        // Live preview effective price/cost for Variable create fallback
        const previewPrice =
          livePriceNum > 0
            ? livePriceNum
            : prodType === "Variable" && !editingItem && variants.length > 0
              ? Number(variants[0].price || 0)
              : 0;
        const previewMrp =
          liveMrpNum > 0
            ? liveMrpNum
            : prodType === "Variable" && !editingItem && variants.length > 0
              ? Number(variants[0].mrp || variants[0].price || 0)
              : previewPrice;
        const previewCost =
          hasLiveCostInput
            ? liveCostNum
            : prodType === "Variable" && !editingItem && variants.length > 0
              ? Number(variants[0].cost || 0)
              : 0;
        const previewHasCost =
          hasLiveCostInput ||
          (prodType === "Variable" && !editingItem && variants.some((v) => v.cost.trim() !== ""));

        // Sticky Save Bar live readiness checklist
        const missingHints: string[] = [];
        if (!prodName.trim()) missingHints.push("Product Name");
        if (prodType === "Variable" && !editingItem) {
          if (variants.length === 0) missingHints.push("at least 1 Variant");
        } else if (previewPrice <= 0) {
          missingHints.push("Selling Price");
        }
        if (prodType === "Combo" && comboComponents.length === 0) {
          missingHints.push("at least 1 Bundle Item");
        }
        const mrpBelowSelling =
          prodMrp.trim() !== "" && livePriceNum > 0 && liveMrpNum < livePriceNum;
        if (mrpBelowSelling) missingHints.push("MRP ≥ Selling Price");

        return (
          <div className="space-y-4">
            {/* 1. Sleek Compact Studio Header */}
            <header className="flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="flex items-center gap-3 min-w-0">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-xs">
                  {editingItem ? <Edit3 size={18} /> : <PackagePlus size={19} />}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="truncate text-[20px] font-semibold tracking-tight text-ink">
                      {editingItem ? `Edit: ${editingItem.name}` : "Create Product"}
                    </h1>
                    {editingItem?.variant_label ? (
                      <span className="rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                        Variant: {editingItem.variant_label}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[12.5px] text-ink-2">
                    {editingItem
                      ? "Update pricing, store visibility, policies, and product configuration."
                      : "Fast retail studio — synced across Counter POS, Online Storefront, and Inventory."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {editingItem ? (
                  <button
                    type="button"
                    onClick={cancelEditingProduct}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
                  >
                    <ArrowLeft size={14} />
                    All Products ({items.length})
                  </button>
                ) : (
                  <>
                    <Link
                      href="/products"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
                    >
                      <Boxes size={14} className="text-ink-3" />
                      All Products ({items.length})
                    </Link>
                    <Link
                      href="/products/categories"
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
                    >
                      <FolderTree size={14} className="text-ink-3" />
                      Categories ({parents.length})
                    </Link>
                  </>
                )}
              </div>
            </header>

            {/* 2. Single-Row Segmented Product Type Bar + 1-Line Plain-English Explainer Pill */}
            <div className="rounded-2xl border border-line bg-surface p-2 shadow-2xs space-y-2">
              <div
                role="radiogroup"
                aria-label="Product Type"
                className="grid grid-cols-2 gap-1 sm:grid-cols-5"
              >
                {productTypeOptions.map(({ value, label, explainer, Icon }) => {
                  const active = prodType === value;
                  const disabledInEdit = Boolean(
                    editingItem && value === "Variable" && prodType !== "Variable",
                  );
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={disabledInEdit}
                      onClick={() => handleSelectProductType(value)}
                      title={
                        disabledInEdit
                          ? "Create a new Variable product to build multi-variant matrices"
                          : `${label} — ${explainer}`
                      }
                      className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-[12.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        active
                          ? "bg-accent text-accent-ink shadow-xs"
                          : "text-ink-2 hover:bg-bg hover:text-ink"
                      }`}
                    >
                      <Icon size={15} className="shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 rounded-xl bg-bg/80 px-3 py-1.5 text-[12px] text-ink-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-md bg-accent-soft text-accent">
                  <ActiveTypeIcon size={12} />
                </span>
                <p className="leading-snug">
                  <strong className="font-semibold text-ink">{activeTypeMeta.label}:</strong>{" "}
                  {activeTypeMeta.explainer}
                </p>
              </div>
            </div>

            {/* 3. Focused 2-Column Studio Form + Sticky Bottom Save Bar */}
            <form onSubmit={(e) => void handleSaveProduct(e)} className="space-y-5 pb-28">
              <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                {/* =========================================================
                    LEFT COLUMN — ONLY 3 CLEAN CORE CARDS VISIBLE BY DEFAULT
                   ========================================================= */}
                <div className="min-w-0 space-y-4">
                  {/* CARD 1: CORE DETAILS */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
                          <Package size={16} />
                        </span>
                        <h2 className="text-[15px] font-semibold text-ink">Core Details</h2>
                      </div>
                      {fashionModeEnabled ? (
                        <span className="rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-orange-700 dark:border-orange-800/70 dark:bg-orange-950/60 dark:text-orange-300">
                          Fashion Categories Active
                        </span>
                      ) : null}
                    </div>

                    {/* Product Name Hero Input */}
                    <label htmlFor="product-name-input" className="block text-[12.5px] font-semibold text-ink">
                      Product Name <span className="text-rose-500">*</span>
                      <input
                        id="product-name-input"
                        ref={prodNameInputRef}
                        value={prodName}
                        onChange={(e) => setProdName(e.target.value)}
                        required
                        placeholder={
                          prodType === "Variable"
                            ? "e.g. Organic Basmati Rice or Classic Cotton Tee"
                            : prodType === "Weighted"
                              ? "e.g. Fresh Alphonso Mangoes (Loose)"
                              : prodType === "Combo"
                                ? "e.g. Morning Breakfast Value Bundle"
                                : prodType === "Service"
                                  ? "e.g. Express Garment Alteration"
                                  : "e.g. Amul Taaza Toned Milk 1L"
                        }
                        className="mt-1.5 h-11 w-full rounded-xl border border-line bg-bg px-3.5 text-[15px] font-medium text-ink outline-none transition placeholder:font-normal placeholder:text-ink-3 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                      />
                    </label>

                    {/* Clean 3-Column Taxonomy Row: Category, Subcategory, Brand */}
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="min-w-0 text-[12.5px] font-semibold text-ink">
                        <span>
                          Category <span className="text-rose-500">*</span>
                        </span>
                        {fashionModeEnabled ? (
                          <select
                            value={fashionCategory}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFashionCategory(val);
                              const matchedParent = parents.find(
                                (c) => c.name.toLowerCase() === val.toLowerCase(),
                              );
                              if (matchedParent?.id) {
                                setProdCategoryId(matchedParent.id);
                              }
                            }}
                            className="mt-1.5 h-10 w-full rounded-xl border border-orange-300 bg-orange-50/40 px-3 text-[13px] font-medium text-ink outline-none focus:border-orange-500 focus:bg-surface dark:border-orange-700/70 dark:bg-orange-950/30"
                          >
                            {FASHION_MODE_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="mt-1.5 flex gap-1.5">
                            <select
                              value={prodCategoryId}
                              onChange={(e) => {
                                setProdCategoryId(e.target.value);
                                setProdSubCategoryId("");
                              }}
                              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-[13px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                            >
                              <option value="">Choose Category</option>
                              {parents.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => setQuickModal("category")}
                              title="Quick Create Category"
                              aria-label="Quick Create Category"
                              className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                            >
                              <Plus size={15} />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 text-[12.5px] font-semibold text-ink">
                        <span>Subcategory</span>
                        <div className="mt-1.5 flex gap-1.5">
                          <select
                            value={prodSubCategoryId}
                            onChange={(e) => setProdSubCategoryId(e.target.value)}
                            className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-[13px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                          >
                            <option value="">Optional</option>
                            {filteredSubCategories.map((sub) => (
                              <option key={sub.id} value={sub.id}>
                                {sub.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setQuickModal("subcategory")}
                            title="Quick Create Subcategory"
                            aria-label="Quick Create Subcategory"
                            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>

                      <div className="min-w-0 text-[12.5px] font-semibold text-ink">
                        <span>Brand</span>
                        <div className="mt-1.5 flex gap-1.5">
                          <select
                            value={prodBrandId}
                            onChange={(e) => setProdBrandId(e.target.value)}
                            className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-[13px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                          >
                            <option value="">Optional</option>
                            {brands.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setQuickModal("brand")}
                            title="Quick Create Brand"
                            aria-label="Quick Create Brand"
                            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Description + Inline Generate with AI Button */}
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="product-description-input"
                          className="text-[12.5px] font-semibold text-ink"
                        >
                          Description
                        </label>
                        <div className="flex items-center gap-2">
                          {aiStatus.unlimited || isUnlimitedAiCredits(aiStatus.creditsLeft) ? (
                            <span className="hidden sm:inline text-[11px] font-medium text-ink-3 tabular-nums">
                              Unlimited
                            </span>
                          ) : aiStatus.creditsLeft !== null ? (
                            <span className="hidden sm:inline text-[11px] font-medium text-ink-3 tabular-nums">
                              {aiStatus.creditsLeft.toLocaleString("en-IN")} credits left
                            </span>
                          ) : null}
                          <button
                            type="button"
                            disabled={generatingDescription || (aiStatus.loaded && !aiStatus.ready)}
                            onClick={() => void handleGenerateAiDescription()}
                            title={
                              aiStatus.loaded && !aiStatus.ready
                                ? "AI service is not configured yet in Super Admin AI Settings."
                                : aiStatus.unlimited || isUnlimitedAiCredits(aiStatus.creditsLeft)
                                  ? "Generate retail product description with AI · Unlimited credits"
                                  : aiStatus.creditsLeft !== null
                                    ? `Generate retail product description with AI (1 credit) · ${aiStatus.creditsLeft.toLocaleString("en-IN")} credits remaining`
                                    : "Generate retail product description with AI (1 credit)"
                            }
                            className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-3 text-[11.5px] font-semibold text-accent shadow-2xs transition hover:border-accent hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {generatingDescription ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Wand2 size={12} />
                            )}
                            <span>{generatingDescription ? "Generating..." : "Generate with AI"}</span>
                            {!(aiStatus.unlimited || isUnlimitedAiCredits(aiStatus.creditsLeft)) ? (
                              <span className="rounded-full bg-accent px-1.5 py-0.5 text-[9.5px] font-bold leading-none text-accent-ink tabular-nums">
                                1 credit
                              </span>
                            ) : null}
                          </button>
                        </div>
                      </div>
                      <textarea
                        id="product-description-input"
                        rows={3}
                        value={prodNote}
                        onChange={(e) => setProdNote(e.target.value)}
                        placeholder="Highlight key features, ingredients, sizing notes, or storefront selling points..."
                        className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3.5 py-2.5 text-[13.5px] font-normal text-ink outline-none transition placeholder:text-ink-3 focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                      />
                    </div>

                    {/* First-Class 33-Field Product Identity, Packaging, Shelf Life & Storage */}
                    <div className="rounded-xl border border-line bg-bg/45 p-4 space-y-3.5">
                      <div className="flex items-center gap-2">
                        <ShieldCheck size={15} className="text-accent" />
                        <span className="text-[12.5px] font-semibold text-ink">
                          Product Master, Packaging &amp; Storage Profile
                        </span>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="block text-[12px] font-semibold text-ink">
                          Inventory Type
                          <select
                            value={prodType === "Service" ? "service" : inventoryType}
                            disabled={prodType === "Service"}
                            onChange={(e) => setInventoryType(e.target.value as InventoryTypeOption)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-60"
                          >
                            {INVENTORY_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          Manufacturer
                          <input
                            value={prodManufacturer}
                            onChange={(e) => setProdManufacturer(e.target.value)}
                            placeholder="e.g. GCMMF Ltd / HUL / Sun Pharma"
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          FSSAI / Licence No.
                          <input
                            value={prodFssaiLicenseNo}
                            onChange={(e) => setProdFssaiLicenseNo(e.target.value)}
                            placeholder="14-digit FSSAI or DL No."
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="block text-[12px] font-semibold text-ink">
                          Pack Size
                          <input
                            value={prodPackSize}
                            onChange={(e) => setProdPackSize(e.target.value)}
                            placeholder="e.g. 500g, 1L, 10 Tabs"
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          Pack Config / Units per Case
                          <input
                            value={prodPackConfigUnits}
                            onChange={(e) => setProdPackConfigUnits(e.target.value)}
                            placeholder="e.g. 12 per case / 24 per box"
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          Packaging Type
                          <select
                            value={prodPackagingType}
                            onChange={(e) => setProdPackagingType(e.target.value)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            <option value="">Select Packaging</option>
                            {PACKAGING_TYPE_OPTIONS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <label className="block text-[12px] font-semibold text-ink">
                          Product Form
                          <select
                            value={prodProductForm}
                            onChange={(e) => setProdProductForm(e.target.value)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            <option value="">Select Form</option>
                            {PRODUCT_FORM_OPTIONS.map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          Selling Format
                          <select
                            value={prodSellingFormat}
                            onChange={(e) => setProdSellingFormat(e.target.value)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            {SELLING_FORMAT_OPTIONS.map((sf) => (
                              <option key={sf} value={sf}>
                                {sf}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          Storage Type
                          <select
                            value={prodStorageType}
                            onChange={(e) => setProdStorageType(e.target.value)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            {STORAGE_TYPE_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="text-[12px] font-semibold text-ink">
                          <span className="inline-flex items-center gap-1">
                            Shelf Life
                            <span className="text-[10.5px] font-normal text-ink-3">
                              (auto-calculates Expiry from Mfg Date)
                            </span>
                          </span>
                          <div className="mt-1.5 flex gap-1.5">
                            <input
                              type="number"
                              min="1"
                              max="36500"
                              value={prodShelfLifeValue}
                              onChange={(e) =>
                                handleShelfLifeChange(e.target.value, prodShelfLifeUnit)
                              }
                              placeholder="e.g. 180"
                              className="num h-9.5 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            />
                            <select
                              value={prodShelfLifeUnit}
                              onChange={(e) =>
                                handleShelfLifeChange(
                                  prodShelfLifeValue,
                                  e.target.value as ShelfLifeUnit,
                                )
                              }
                              className="h-9.5 w-28 rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            >
                              <option value="days">Days</option>
                              <option value="months">Months</option>
                              <option value="years">Years</option>
                            </select>
                          </div>
                        </div>

                        <label className="block text-[12px] font-semibold text-ink">
                          Preferred Vendor / Supplier
                          <select
                            value={prodPreferredSupplierId}
                            onChange={(e) => setProdPreferredSupplierId(e.target.value)}
                            className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            <option value="">Select Preferred Vendor (Optional)</option>
                            {suppliers.map((sup) => (
                              <option key={sup.id} value={sup.id}>
                                {sup.name}
                                {sup.gstin ? ` (${sup.gstin})` : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* Collapsible Accordion: Codes & Barcodes (Collapsed by default with live SKU chip!) */}
                    <div className="rounded-xl border border-line bg-bg/55">
                      <button
                        type="button"
                        aria-expanded={showCodesAccordion}
                        onClick={() => setShowCodesAccordion((v) => !v)}
                        className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-bg/90 rounded-xl"
                      >
                        <div className="flex items-center gap-2">
                          <Barcode size={15} className="text-accent" />
                          <span className="text-[12.5px] font-semibold text-ink">
                            Codes &amp; Barcodes
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                            SKU: {prodSku.trim() || "Auto"}
                          </span>
                          <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] text-ink-2">
                            {prodBarcode.trim() ? `Barcode: ${prodBarcode.trim()}` : "Optional EAN/UPC"}
                          </span>
                          {showCodesAccordion ? (
                            <ChevronUp size={15} className="text-ink-3" />
                          ) : (
                            <ChevronDown size={15} className="text-ink-3" />
                          )}
                        </div>
                      </button>

                      {showCodesAccordion ? (
                        <div className="grid gap-3 border-t border-line p-3.5 sm:grid-cols-3">
                          <div className="text-[12px] font-semibold text-ink">
                            <span>
                              {prodType === "Variable" && !editingItem
                                ? "Base SKU Prefix"
                                : "Internal SKU"}{" "}
                              <span className="text-rose-500">*</span>
                            </span>
                            <div className="mt-1.5 flex gap-1.5">
                              <input
                                value={prodSku}
                                onChange={(e) => setProdSku(e.target.value)}
                                required
                                placeholder="Auto-generated SKU"
                                className="num h-9.5 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                              />
                              <button
                                type="button"
                                onClick={() => setProdSku(randomCode())}
                                className="inline-flex h-9.5 shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-accent/30 bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent transition hover:opacity-90"
                              >
                                <RefreshCw size={12} />
                                Generate
                              </button>
                            </div>
                          </div>

                          {!(prodType === "Variable" && !editingItem) ? (
                            <label className="block text-[12px] font-semibold text-ink">
                              Manufacturer Barcode (EAN-13 / UPC)
                              <input
                                value={prodBarcode}
                                onChange={(e) => setProdBarcode(e.target.value)}
                                placeholder="Scan or enter barcode"
                                className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                              />
                            </label>
                          ) : (
                            <div className="flex items-center rounded-xl border border-dashed border-line bg-surface/60 px-3 py-2 text-[11px] text-ink-2">
                              Each variant has its own SKU &amp; Barcode in the Variant Matrix below.
                            </div>
                          )}

                          <label className="block text-[12px] font-semibold text-ink">
                            Barcode Symbology
                            <select
                              value={prodSymbology}
                              onChange={(e) => setProdSymbology(e.target.value)}
                              className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            >
                              <option value="CODE128">Code 128</option>
                              <option value="CODE39">Code 39</option>
                              <option value="EAN13">EAN-13</option>
                              <option value="EAN8">EAN-8</option>
                              <option value="UPC">UPC-A</option>
                            </select>
                          </label>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  {/* CARD 2: PRICING & TAX */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
                          <Tag size={16} />
                        </span>
                        <h2 className="text-[15px] font-semibold text-ink">Pricing &amp; Tax</h2>
                      </div>

                      {/* Live Margin, Profit & Savings Pills in Card Header */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {liveMarginPct !== null && liveProfit !== null ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums ${
                              liveProfit >= 0
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300"
                            }`}
                          >
                            Margin {liveMarginPct.toFixed(1)}% ·{" "}
                            {liveProfit >= 0
                              ? `Profit ₹${liveProfit.toFixed(2)}`
                              : `Loss ₹${Math.abs(liveProfit).toFixed(2)}`}
                          </span>
                        ) : null}
                        {liveSavingsPct !== null && liveSavingsPct > 0 ? (
                          <span className="inline-flex items-center rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
                            {liveSavingsPct}% OFF
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Hero 4-Col Bi-Directional Pricing Strip (Cost, Selling ↔ MRP ↔ Discount) */}
                    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block text-[12.5px] font-semibold text-ink">
                        <span className="inline-flex items-center">
                          {prodType === "Variable" && !editingItem
                            ? "Default Cost (₹)"
                            : prodType === "Weighted"
                              ? "Cost / kg (₹)"
                              : "Purchase Cost (₹)"}{" "}
                          {!(prodType === "Variable" && !editingItem) ? (
                            <span className="ml-0.5 text-rose-500">*</span>
                          ) : null}
                          <InfoTooltip
                            title="Purchase Cost"
                            content="Your buying / landed cost per unit. Powers COGS, profit margins, and inventory valuation."
                          />
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          required={!(prodType === "Variable" && !editingItem)}
                          value={prodCost}
                          onChange={(e) => setProdCost(e.target.value)}
                          placeholder="0.00"
                          className="num mt-1.5 h-10.5 w-full rounded-xl border border-line bg-bg px-3 text-[14px] font-medium text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                        />
                      </label>

                      <label className="block text-[12.5px] font-semibold text-ink">
                        <span className="inline-flex items-center">
                          {prodType === "Variable" && !editingItem ? "Default MRP (₹)" : "MRP (₹)"}
                          <InfoTooltip
                            title="Maximum Retail Price (MRP)"
                            content="Bi-directionally synced with Discount and Selling Price. Raise MRP above Selling Price to show strikeout savings."
                          />
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min={prodPrice ? Number(prodPrice).toFixed(2) : undefined}
                          value={prodMrp}
                          onChange={(e) => handleBiDirMrpChange(e.target.value)}
                          placeholder={prodPrice || "0.00"}
                          className={`num mt-1.5 h-10.5 w-full rounded-xl border bg-bg px-3 text-[14px] font-medium text-ink outline-none transition focus:bg-surface focus:ring-2 focus:ring-accent/15 ${
                            mrpBelowSelling
                              ? "border-rose-500 focus:border-rose-500"
                              : "border-line focus:border-accent"
                          }`}
                        />
                        {mrpBelowSelling ? (
                          <span className="mt-1 block text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            MRP cannot be lower than Selling Price.
                          </span>
                        ) : liveSavingsPct !== null && liveSavingsPct > 0 ? (
                          <span className="mt-1 block text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-300">
                            Saves ₹{(liveMrpNum - livePriceNum).toFixed(2)} ({liveSavingsPct}% OFF)
                          </span>
                        ) : null}
                      </label>

                      <div className="block text-[12.5px] font-semibold text-ink">
                        <span className="inline-flex items-center">
                          Discount (MRP → Price)
                          <InfoTooltip
                            title="Bi-directional Discount Calculator"
                            content="Edit Discount (% or ₹) to auto-calculate Selling Price, or edit Selling Price to auto-update Discount."
                          />
                        </span>
                        <div className="mt-1.5 flex gap-1">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={prodDiscount}
                            onChange={(e) => handleBiDirDiscountChange(e.target.value)}
                            placeholder="0"
                            className="num h-10.5 min-w-0 flex-1 rounded-xl border border-line bg-bg px-2.5 text-[14px] font-medium text-ink outline-none transition focus:border-accent focus:bg-surface"
                          />
                          <select
                            aria-label="Discount Type"
                            value={prodDiscountType}
                            onChange={(e) =>
                              handleBiDirDiscountChange(prodDiscount, e.target.value)
                            }
                            className="h-10.5 w-18 shrink-0 rounded-xl border border-line bg-bg px-1.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                          >
                            <option value="Percentage">%</option>
                            <option value="Fixed">₹</option>
                          </select>
                        </div>
                      </div>

                      <label className="block text-[12.5px] font-semibold text-ink">
                        <span className="inline-flex items-center">
                          {prodType === "Variable" && !editingItem
                            ? "Default Selling (₹)"
                            : prodType === "Weighted"
                              ? "Selling / kg (₹)"
                              : "Selling Price (₹)"}{" "}
                          {!(prodType === "Variable" && !editingItem) ? (
                            <span className="ml-0.5 text-rose-500">*</span>
                          ) : null}
                          <InfoTooltip
                            title="Selling Price"
                            content="The checkout price shoppers pay on Counter POS and Online Store. Auto-syncs Discount against MRP."
                          />
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          required={!(prodType === "Variable" && !editingItem)}
                          value={prodPrice}
                          onChange={(e) => handleBiDirPriceChange(e.target.value)}
                          placeholder="0.00"
                          className="num mt-1.5 h-10.5 w-full rounded-xl border border-line bg-bg px-3 text-[14px] font-semibold text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                        />
                      </label>
                    </div>

                    {/* Unified GST Slab Picker (Q2 = Option A) — hidden automatically when Global Tax or Tax-Free is active */}
                    {!storeTaxPolicy.taxEnabled || storeTaxPolicy.taxScope === "global" ? (
                      <div className="rounded-xl border border-line bg-surface-muted/45 px-3.5 py-2.5 text-[12px] leading-relaxed text-ink-2">
                        {!storeTaxPolicy.taxEnabled ? (
                          <>
                            <span className="font-semibold text-ink">Tax is turned off for this store</span> (0% applied
                            across POS, Online Store &amp; Kiosk) &mdash; managed in{" "}
                            <Link href="/settings/taxes" className="font-semibold text-accent hover:underline">
                              Store Settings &rarr; Taxes &amp; GST
                            </Link>
                            .
                          </>
                        ) : (
                          <>
                            <span className="font-semibold text-ink">Global tax is active</span>
                            {storeTaxPolicy.globalTaxRates.length > 0
                              ? ` (${storeTaxPolicy.globalTaxRates
                                  .map(
                                    (r) =>
                                      `${r.name} ${Number(((r.rate_bps ?? 0) / 100).toFixed(2))}%`,
                                  )
                                  .join(" + ")})`
                              : ""}{" "}
                            &mdash; managed in{" "}
                            <Link href="/settings/taxes" className="font-semibold text-accent hover:underline">
                              Store Settings &rarr; Taxes &amp; GST
                            </Link>
                            .
                          </>
                        )}
                      </div>
                    ) : (
                    <div className="rounded-xl border border-line bg-bg/45 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-ink">
                          GST Tax Slab &amp; HSN Classification
                        </span>
                        {(() => {
                          const gstRate = Math.max(0, Number(prodGst || 0) || 0);
                          const cessRate = Math.min(100, Math.max(0, Number(prodCess || 0) || 0));
                          const half = Number((gstRate / 2).toFixed(3));
                          return (
                            <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                                CGST {half}%
                              </span>
                              <span className="text-[11px] font-bold text-ink-3">+</span>
                              <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300">
                                SGST {half}%
                              </span>
                              {cessRate > 0 ? (
                                <>
                                  <span className="text-[11px] font-bold text-ink-3">+</span>
                                  <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                                    Cess {cessRate}%
                                  </span>
                                </>
                              ) : null}
                              <span className="text-[10.5px] text-ink-3">
                                (Inter-state IGST {gstRate}%{cessRate > 0 ? ` + ${cessRate}% Cess` : ""})
                              </span>
                            </div>
                          );
                        })()}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {GST_STANDARD_SLABS.map((slab) => {
                          const active = !prodCustomGstMode && prodGst === slab;
                          return (
                            <button
                              key={slab}
                              type="button"
                              onClick={() => {
                                prodGstTouchedRef.current = true;
                                setProdCustomGstMode(false);
                                setProdGst(slab);
                              }}
                              className={`h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-semibold tabular-nums transition ${
                                active
                                  ? "border-accent bg-accent text-accent-ink shadow-2xs"
                                  : "border-line bg-surface text-ink hover:border-accent/40"
                              }`}
                            >
                              {slab}%
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setProdCustomGstMode(true)}
                          className={`h-8 cursor-pointer rounded-lg border px-2.5 text-xs font-semibold transition ${
                            prodCustomGstMode
                              ? "border-accent bg-accent text-accent-ink shadow-2xs"
                              : "border-line bg-surface text-ink-2 hover:border-accent/40"
                          }`}
                        >
                          Custom %
                        </button>
                        {prodCustomGstMode ? (
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="40"
                            value={prodGst}
                            onChange={(e) => {
                              prodGstTouchedRef.current = true;
                              setProdGst(e.target.value);
                            }}
                            placeholder="e.g. 1.5"
                            className="num h-8 w-24 rounded-lg border border-accent bg-surface px-2 text-xs font-semibold text-ink outline-none"
                          />
                        ) : null}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
                        <label className="block text-[12px] font-semibold text-ink">
                          GST Cess (%) <span className="font-normal text-muted">(Optional, 0–100%)</span>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            value={prodCess}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === "") {
                                setProdCess("");
                                return;
                              }
                              const num = Number(raw);
                              if (!Number.isFinite(num)) return;
                              setProdCess(num > 100 ? "100" : num < 0 ? "0" : raw);
                            }}
                            placeholder="0 (e.g. 12 for aerated drinks)"
                            className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>

                        <label className="block text-[12px] font-semibold text-ink">
                          HSN / SAC Code (4–8 digits)
                          <input
                            value={prodHsn}
                            onChange={(e) => setProdHsn(e.target.value.replace(/\D/g, "").slice(0, 8))}
                            placeholder="e.g. 0401, 210690"
                            className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="rounded-xl border border-line bg-surface-muted/45 px-3 py-2 text-[11.5px] leading-snug text-muted">
                        GST pricing mode (Inclusive vs Exclusive) is configured store-wide in{" "}
                        <Link href="/settings/taxes" className="font-semibold text-accent hover:underline">
                          Settings &rarr; Taxes &amp; GST
                        </Link>
                        .
                      </div>
                    </div>
                    )}

                    {/* Collapsible Accordion: Advanced Pricing & Scheduling */}
                    <div className="rounded-xl border border-line bg-bg/55">
                      <button
                        type="button"
                        aria-expanded={showAdvancedPricing}
                        onClick={() => setShowAdvancedPricing((v) => !v)}
                        className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-bg/90"
                      >
                        <div className="flex items-center gap-2">
                          <SlidersHorizontal size={14} className="text-accent" />
                          <span className="text-[12.5px] font-semibold text-ink">
                            Wholesale, Floor Price &amp; Scheduled Pricing
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {advancedSummaryChips.length > 0 ? (
                            advancedSummaryChips.slice(0, 3).map((chip) => (
                              <span
                                key={chip}
                                className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink-2"
                              >
                                {chip}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-ink-3">
                              Wholesale · Min Floor · Schedule · Loyalty
                            </span>
                          )}
                          {showAdvancedPricing ? (
                            <ChevronUp size={15} className="text-ink-3" />
                          ) : (
                            <ChevronDown size={15} className="text-ink-3" />
                          )}
                        </div>
                      </button>

                      {showAdvancedPricing ? (
                        <div className="grid gap-3 border-t border-line p-3.5 sm:grid-cols-3">
                          <label className="block text-[12px] font-semibold text-ink">
                            Wholesale Price (₹)
                            <input
                              type="number"
                              step="0.01"
                              value={prodWholesale}
                              onChange={(e) => setProdWholesale(e.target.value)}
                              placeholder="0.00"
                              className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            />
                          </label>

                          <label className="block text-[12px] font-semibold text-ink">
                            Min Selling Price (₹)
                            <input
                              type="number"
                              step="0.01"
                              value={prodMinPrice}
                              onChange={(e) => setProdMinPrice(e.target.value)}
                              placeholder="0.00"
                              className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            />
                          </label>

                          <label className="block text-[12px] font-semibold text-ink">
                            Bonus Loyalty Points
                            <input
                              type="number"
                              value={prodPoints}
                              onChange={(e) => setProdPoints(e.target.value)}
                              placeholder="0"
                              className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                            />
                          </label>

                          <div className="block text-[12px] font-semibold text-ink sm:col-span-3">
                            Scheduled Price Effective From
                            <div className="mt-1.5 font-normal">
                              <DateTimePicker
                                value={priceEffectiveFrom}
                                onChange={setPriceEffectiveFrom}
                                placeholder="Apply immediately (optional)"
                              />
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  {/* CARD 3: DYNAMIC TYPE-SPECIFIC INVENTORY & CONFIGURATION */}
                  <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 place-items-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                          <ActiveTypeIcon size={16} />
                        </span>
                        <h2 className="text-[15px] font-semibold text-ink">
                          {prodType === "Variable"
                            ? "Variants & Stock"
                            : prodType === "Weighted"
                              ? "Weighing Scale & Stock"
                              : prodType === "Combo"
                                ? "Bundle Items & Unit"
                                : prodType === "Service"
                                  ? "Service Configuration"
                                  : "Inventory & Opening Stock"}
                        </h2>
                      </div>
                      {!editingItem &&
                      (prodType === "Single" || prodType === "Weighted") &&
                      totalOpeningQty > 0 ? (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                          Total Opening: {totalOpeningQty} {activeUnitShort}
                        </span>
                      ) : null}
                    </div>

                    {/* TYPE: WEIGHTED — Scale PLU Strip */}
                    {prodType === "Weighted" ? (
                      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/45 p-3.5 dark:border-emerald-800/70 dark:bg-emerald-950/25">
                        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
                          <div className="min-w-0 text-[12.5px] font-semibold text-ink">
                            <span className="block truncate">
                              Scale PLU Code <span className="text-rose-500">*</span>
                            </span>
                            <div className="mt-1.5 flex gap-1.5">
                              <input
                                value={pluCode}
                                onChange={(e) =>
                                  setPluCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                                }
                                placeholder="e.g. 101"
                                required
                                className="num h-10 min-w-0 flex-1 rounded-xl border border-emerald-300 bg-surface px-3 font-mono text-sm font-semibold text-ink outline-none focus:border-emerald-600 dark:border-emerald-700"
                              />
                              <button
                                type="button"
                                onClick={() => setPluCode(suggestNextPlu())}
                                className="inline-flex h-10 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-xl border border-emerald-300 bg-emerald-100 px-3 text-[11.5px] font-semibold text-emerald-800 transition hover:bg-emerald-200 dark:border-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200"
                              >
                                Auto PLU
                              </button>
                            </div>
                          </div>
                          <label className="min-w-0 text-[12.5px] font-semibold text-ink">
                            Min Weight (kg)
                            <input
                              value={minWeightKg}
                              onChange={(e) => setMinWeightKg(e.target.value)}
                              className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                            />
                          </label>
                          <label className="min-w-0 text-[12.5px] font-semibold text-ink">
                            Max Weight (kg)
                            <input
                              value={maxWeightKg}
                              onChange={(e) => setMaxWeightKg(e.target.value)}
                              className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                            />
                          </label>
                        </div>
                        <p className="mt-2 text-[11.5px] text-ink-2">
                          Match this 3–6 digit <strong>PLU</strong> on your weighing scale so scanned weight labels resolve automatically at POS.
                        </p>
                      </div>
                    ) : null}

                    {/* TYPE: SERVICE — Minimal Info Banner */}
                    {prodType === "Service" ? (
                      <div className="flex items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-3 text-[12.5px] text-blue-900 dark:border-blue-800/70 dark:bg-blue-950/35 dark:text-blue-200">
                        <Briefcase size={15} className="mt-0.5 shrink-0 text-blue-600 dark:text-blue-400" />
                        <p>
                          Service products do not track physical inventory or appear in stock alerts.
                        </p>
                      </div>
                    ) : null}

                    {/* TYPE: COMBO / BUNDLE — Full Bundle Items Studio */}
                    {prodType === "Combo" ? (
                      <ProductStudioComboCard
                        comboComponents={comboComponents}
                        setComboComponents={setComboComponents}
                        comboSearchQuery={comboSearchQuery}
                        setComboSearchQuery={setComboSearchQuery}
                        comboSearchResults={comboSearchResults}
                        comboSearching={comboSearching}
                        onAddComponent={addComboComponentItem}
                        sellingPricePaise={Math.round(livePriceNum * 100)}
                        onApplyBundleCost={(costRs) => setProdCost(costRs)}
                      />
                    ) : null}

                    {/* Product Unit + Min / Max / Reorder Qty Controls */}
                    <div className={`grid gap-3.5 ${isPhysicalStockType ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-1"}`}>
                      <div className="min-w-0 text-[12.5px] font-semibold text-ink">
                        <span className="inline-flex items-center">
                          Product Unit <span className="ml-0.5 text-rose-500">*</span>
                          <InfoTooltip
                            title="Product Unit"
                            content="The measurement unit used for checkout and inventory ledger (e.g., Piece, Kg, Litre, Pack, Service)."
                          />
                        </span>
                        <div className="mt-1.5 flex gap-1.5">
                          <select
                            value={prodUnitId}
                            onChange={(e) => setProdUnitId(e.target.value)}
                            className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 text-[13px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                          >
                            <option value="">Choose Unit</option>
                            {units.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.short_name})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setQuickModal("unit")}
                            title="Quick Create Unit"
                            aria-label="Quick Create Unit"
                            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      </div>

                      {isPhysicalStockType ? (
                        <>
                          <label className="min-w-0 text-[12.5px] font-semibold text-ink">
                            <span className="inline-flex items-center">
                              {prodType === "Weighted" ? "Min / Reorder (kg)" : "Min / Reorder Level"}
                              <InfoTooltip
                                title="Min / Reorder Level"
                                content="Flags this product as Low Stock and triggers purchase reorder suggestions at or below this quantity."
                              />
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={prodAlertQty}
                              onChange={(e) => setProdAlertQty(e.target.value)}
                              placeholder="5"
                              className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13.5px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                            />
                          </label>

                          <label className="min-w-0 text-[12.5px] font-semibold text-ink">
                            <span className="inline-flex items-center">
                              Max Stock Level
                              <InfoTooltip
                                title="Max Stock Cap"
                                content="Upper inventory ceiling used by Automated Reorder Suggestions to avoid overstocking."
                              />
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={prodMaxStock}
                              onChange={(e) => setProdMaxStock(e.target.value)}
                              placeholder="e.g. 100"
                              className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13.5px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                            />
                          </label>

                          <label className="min-w-0 text-[12.5px] font-semibold text-ink">
                            <span className="inline-flex items-center">
                              Reorder Qty
                              <InfoTooltip
                                title="Standard Reorder Quantity"
                                content="Default quantity pre-filled when generating Draft Purchase Orders from Reorder Suggestions."
                              />
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={prodReorderQty}
                              onChange={(e) => setProdReorderQty(e.target.value)}
                              placeholder="e.g. 25"
                              className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13.5px] font-normal text-ink outline-none transition focus:border-accent focus:bg-surface"
                            />
                          </label>
                        </>
                      ) : null}
                    </div>

                    {/* Universal Initial Batch #, Mfg Date & Expiry / Best-Before Controls */}
                    {isPhysicalStockType ? (
                      <div
                        className={`rounded-xl border p-4 space-y-3 ${
                          trackExpiry
                            ? "border-emerald-300/80 bg-emerald-50/45 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                            : "border-line bg-bg/45"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CalendarClock
                              size={15}
                              className={
                                trackExpiry
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-ink-2"
                              }
                            />
                            <div>
                              <span className="text-[12.5px] font-semibold text-ink">
                                Batch, Manufacturing Date &amp; Expiry (FEFO)
                              </span>
                              <span className="ml-2 text-[11px] text-ink-3">
                                Optional — enable to track Batch #, Mfg Date &amp; Expiry (FEFO)
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={trackExpiry}
                            aria-label="Track Batch and Expiry (FEFO)"
                            onClick={() => setTrackExpiry((v) => !v)}
                            className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                              trackExpiry
                                ? "bg-emerald-600"
                                : "bg-slate-300 dark:bg-slate-600"
                            }`}
                          >
                            <span
                              className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition-transform ${
                                trackExpiry
                                  ? "translate-x-5"
                                  : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>

                        <div
                          className={`grid gap-3 ${
                            editingItem ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"
                          }`}
                        >
                          <label className="block text-[12px] font-semibold text-ink">
                            {editingItem
                              ? "Sync / Add Batch #"
                              : prodType === "Variable"
                                ? "Default Batch #"
                                : "Initial Batch #"}
                            <input
                              value={pharmacyBatchNumber}
                              onChange={(e) => setPharmacyBatchNumber(e.target.value)}
                              placeholder="e.g. BT-2026-01"
                              className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 font-mono text-xs font-normal text-ink outline-none focus:border-emerald-500"
                            />
                          </label>

                          <div className="text-[12px] font-semibold text-ink">
                            <span className="mb-1.5 block">Mfg Date</span>
                            <DatePicker
                              value={pharmacyMfgDate}
                              onChange={handleMfgDateChange}
                              placeholder="Select Mfg Date"
                              triggerClassName="h-9.5 rounded-xl border-line bg-surface text-xs font-normal"
                            />
                          </div>

                          <div className="text-[12px] font-semibold text-ink">
                            <span className="mb-1.5 flex items-center justify-between gap-1">
                              <span>Expiry / Best-Before</span>
                              {pharmacyMfgDate && prodShelfLifeValue ? (
                                <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  Auto-calc
                                </span>
                              ) : null}
                            </span>
                            <DatePicker
                              value={pharmacyExpDate}
                              onChange={setPharmacyExpDate}
                              placeholder="Select Expiry Date"
                              triggerClassName="h-9.5 rounded-xl border-line bg-surface text-xs font-normal"
                            />
                          </div>

                          {editingItem ? (
                            <label className="block text-[12px] font-semibold text-ink">
                              Batch Qty to Sync (Optional)
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={prodBatchQty}
                                onChange={(e) => setProdBatchQty(e.target.value)}
                                placeholder="e.g. 20"
                                className="num mt-1.5 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-emerald-500"
                              />
                            </label>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* TYPE: STANDARD or WEIGHTED — Smart Opening Stock (Inline Primary Store + Expandable Multi-Location Drawer) */}
                    {!editingItem && (prodType === "Single" || prodType === "Weighted") ? (
                      <div className="space-y-3 border-t border-line pt-4">
                        {primaryLocation ? (() => {
                          const isPrimaryWh = primaryLocation.kind === "warehouse";
                          const primaryVal = openingQtyByLoc[primaryLocation.id] ?? "";
                          return (
                            <div className="flex flex-col gap-3 rounded-xl border border-line bg-bg/60 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                                    isPrimaryWh
                                      ? "bg-amber-100/80 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                                      : "bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                                  }`}
                                >
                                  {isPrimaryWh ? <Warehouse size={16} /> : <Store size={16} />}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-[13px] font-semibold text-ink">
                                      Opening Stock · {primaryLocation.name}
                                    </span>
                                    {isPrimaryWh ? (
                                      <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                                        Warehouse
                                      </span>
                                    ) : (
                                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                                        POS Ready
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-ink-3">
                                    {isPrimaryWh
                                      ? "Saved to warehouse inventory."
                                      : "Immediately sellable on Counter POS & Storefront."}
                                  </p>
                                </div>
                              </div>

                              <div className="relative w-full sm:w-44 shrink-0">
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={primaryVal}
                                  onChange={(e) =>
                                    setOpeningQtyByLoc((prev) => ({
                                      ...prev,
                                      [primaryLocation.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="0"
                                  aria-label={`Opening stock for ${primaryLocation.name}`}
                                  className="num h-10 w-full rounded-xl border border-line bg-surface pl-3 pr-14 text-sm font-semibold text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                                />
                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-ink-3">
                                  {activeUnitShort}
                                </span>
                              </div>
                            </div>
                          );
                        })() : null}

                        {/* Expandable Multi-Location Drawer when tenant has > 1 Stores/Warehouses */}
                        {otherLocationCount > 0 ? (
                          <div className="rounded-xl border border-line bg-bg/45">
                            <button
                              type="button"
                              aria-expanded={showMultiLocationStock}
                              onClick={() => setShowMultiLocationStock((v) => !v)}
                              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-bg"
                            >
                              <span className="flex items-center gap-2 text-[12px] font-semibold text-ink">
                                <Warehouse size={14} className="text-accent" />
                                Allocate across other Stores &amp; Warehouses ({effectiveStockLocations.length} locations)
                              </span>
                              <div className="flex items-center gap-2">
                                {otherLocationsQty > 0 ? (
                                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent tabular-nums">
                                    +{otherLocationsQty} {activeUnitShort}
                                  </span>
                                ) : null}
                                {showMultiLocationStock ? (
                                  <ChevronUp size={15} className="text-ink-3" />
                                ) : (
                                  <ChevronDown size={15} className="text-ink-3" />
                                )}
                              </div>
                            </button>
                            {showMultiLocationStock ? (
                              <div className="border-t border-line p-3.5">
                                <OpeningStockCard
                                  embedded
                                  locations={effectiveStockLocations}
                                  quantities={openingQtyByLoc}
                                  onChange={(locId, qty) => {
                                    setOpeningQtyByLoc((prev) => ({ ...prev, [locId]: qty }));
                                  }}
                                  unitLabel={activeUnitShort}
                                />
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {!showMultiLocationStock && showWarehouseOnlyBanner ? (
                          <WarehouseOnlyGuardrailBanner
                            totalWarehouseQty={totalWarehouseOpeningQty}
                            unitLabel={activeUnitShort}
                          />
                        ) : null}
                      </div>
                    ) : null}

                    {/* TYPE: VARIABLE (Create Mode) — Full Variant × Location Matrix */}
                    {!editingItem && prodType === "Variable" ? (
                      <div className="border-t border-line pt-4">
                        <ProductStudioVariantsMatrix
                          variants={variants}
                          setVariants={setVariants}
                          variantInputName={variantInputName}
                          setVariantInputName={setVariantInputName}
                          onAddVariantRow={(raw) => addVariantRow(raw)}
                          onGenerateFashionVariants={generateFashionVariants}
                          fashionModeEnabled={fashionModeEnabled}
                          hasFashionDimensions={
                            fashionSizes.length > 0 || fashionColors.trim() !== ""
                          }
                          prodCost={prodCost}
                          prodPrice={prodPrice}
                          prodMrp={prodMrp}
                          effectiveStockLocations={effectiveStockLocations}
                          isSingleStoreOnly={isSingleStoreOnly}
                          trackExpiry={trackExpiry}
                          unitShort={activeUnitShort}
                          shelfLifeValue={prodShelfLifeValue}
                          shelfLifeUnit={prodShelfLifeUnit}
                        />
                      </div>
                    ) : null}

                    {/* EDIT MODE — Current Store On-Hand Stock Strip + Add Sibling Variants */}
                    {editingItem && isPhysicalStockType ? (
                      <div className="space-y-3 border-t border-line pt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/65 px-3.5 py-2.5 text-xs text-ink-2">
                          <span>
                            Current store stock:{" "}
                            <strong className="num text-ink">
                              {editingItem.on_hand} {editingItem.unit_short || "units"}
                            </strong>{" "}
                            — adjust or transfer stock from Stock Management.
                          </span>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setShowEditAddVariants((v) => !v)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-2.5 py-1 text-[11.5px] font-semibold text-accent transition hover:opacity-90"
                            >
                              <Plus size={12} />
                              {showEditAddVariants
                                ? "Hide Sibling Variants"
                                : `Add Sibling Variants${variants.length > 0 ? ` (${variants.length})` : ""}`}
                            </button>
                            <Link href="/stock" className="font-semibold text-accent hover:underline">
                              Manage Stock →
                            </Link>
                          </div>
                        </div>

                        {showEditAddVariants ? (
                          <div className="rounded-xl border border-line bg-bg/35 p-3.5">
                            <ProductStudioVariantsMatrix
                              isEditMode
                              variants={variants}
                              setVariants={setVariants}
                              variantInputName={variantInputName}
                              setVariantInputName={setVariantInputName}
                              onAddVariantRow={(raw) => addVariantRow(raw)}
                              onGenerateFashionVariants={generateFashionVariants}
                              fashionModeEnabled={fashionModeEnabled}
                              hasFashionDimensions={
                                fashionSizes.length > 0 || fashionColors.trim() !== ""
                              }
                              prodCost={prodCost}
                              prodPrice={prodPrice}
                              prodMrp={prodMrp}
                              effectiveStockLocations={effectiveStockLocations}
                              isSingleStoreOnly={isSingleStoreOnly}
                              trackExpiry={trackExpiry}
                              unitShort={activeUnitShort}
                              shelfLifeValue={prodShelfLifeValue}
                              shelfLifeUnit={prodShelfLifeUnit}
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                </div>

                {/* =========================================================
                    RIGHT STICKY RAIL (340px — COMPACT, MODERN & VISUAL)
                   ========================================================= */}
                <aside className="min-w-0 space-y-4 lg:sticky lg:top-20">
                  {/* 1. Live Shopper Card Preview */}
                  <ProductLivePreview
                    name={prodName}
                    sku={prodSku}
                    productType={prodType}
                    categoryName={selectedCategoryName}
                    brandName={selectedBrandName}
                    unitLabel={activeUnitShort}
                    image={prodImage || prodGallery[0] || ""}
                    sellingPrice={previewPrice}
                    mrp={previewMrp}
                    cost={previewCost}
                    hasCostInput={previewHasCost}
                    isReturnable={prodIsReturnable}
                    returnWindowDays={
                      prodReturnWindowDays.trim() ? Number(prodReturnWindowDays) : null
                    }
                    storeReturnWindowDays={returnsPolicy.returnWindowDays}
                    onlineVisible={!hideFromOnline}
                    kioskVisible={prodKioskVisible}
                    isPopular={featuredProduct}
                    statusActive={statusActive}
                    comboCount={comboComponents.length}
                    variantCount={variants.length}
                    pluCode={pluCode}
                  />

                  {/* 2. Product Photos & AI Studio (Compact Mode) */}
                  <ProductImageStudio
                    compact
                    productName={prodName}
                    categoryName={selectedCategoryName}
                    storeId={storeId}
                    entityId={editingItem?.id ?? null}
                    aiReady={aiStatus.loaded ? aiStatus.ready : undefined}
                    imageAiReady={aiStatus.loaded ? aiStatus.imageReady : undefined}
                    aiUnlimited={aiStatus.loaded ? aiStatus.unlimited : undefined}
                    aiCreditsLeft={aiStatus.loaded ? aiStatus.creditsLeft : undefined}
                    onAiCreditsUpdated={(credits, unlimited) =>
                      setAiStatus((prev) => ({
                        ...prev,
                        creditsLeft: credits,
                        unlimited: isUnlimitedAiCredits(credits, unlimited),
                      }))
                    }
                    onGeneratedMediaId={(mediaId, url) => {
                      pendingAiMediaRef.current.set(url, mediaId);
                    }}
                    prodImage={prodImage}
                    prodGallery={prodGallery}
                    onSetProdImage={setProdImage}
                    onSetProdGallery={setProdGallery}
                    onFileUpload={handleImageUpload}
                  />

                  {/* 3. Unified Channels, Tracking & Policies Card */}
                  <section className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3.5">
                    <h2 className="text-[13.5px] font-semibold text-ink">
                      Channels, Tracking &amp; Policies
                    </h2>

                    {/* Compact Channel Toggle Rows */}
                    <div className="space-y-2">
                      {[
                        {
                          label: "Active",
                          hint: "Sellable in store catalog",
                          checked: statusActive,
                          onToggle: () => setStatusActive((v) => !v),
                          tone: "bg-emerald-600",
                        },
                        {
                          label: "Show on Online Store",
                          hint: "Visible to online shoppers",
                          checked: !hideFromOnline,
                          onToggle: () => setHideFromOnline((v) => !v),
                          tone: "bg-accent",
                        },
                        {
                          label: "Self-Ordering Kiosk",
                          hint: "Show on kiosk screens",
                          checked: prodKioskVisible,
                          onToggle: () => setProdKioskVisible((v) => !v),
                          tone: "bg-amber-500",
                        },
                        {
                          label: "Popular Highlight",
                          hint: "Feature on POS & Storefront",
                          checked: featuredProduct,
                          onToggle: () => setFeaturedProduct((v) => !v),
                          tone: "bg-accent",
                        },
                      ].map((row) => (
                        <div
                          key={row.label}
                          className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-bg/45 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <span className="block text-[12.5px] font-semibold leading-tight text-ink">
                              {row.label}
                            </span>
                            <span className="block text-[10.5px] text-ink-3">{row.hint}</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={row.checked}
                            aria-label={row.label}
                            onClick={row.onToggle}
                            className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                              row.checked ? row.tone : "bg-slate-300 dark:bg-slate-600"
                            }`}
                          >
                            <span
                              className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition-transform ${
                                row.checked ? "translate-x-5" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Specialized Mode Toggles: Batch & Expiry (FEFO) + Fashion & Virtual Try-On */}
                    <div className="space-y-2.5 border-t border-line pt-3">
                      {isPhysicalStockType ? (
                        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/45 p-3 space-y-3 dark:border-emerald-800/60 dark:bg-emerald-950/25">
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="min-w-0">
                              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                                <Stethoscope size={13} className="text-emerald-600 dark:text-emerald-400" />
                                Track Batch &amp; Expiry (FEFO)
                              </span>
                              <span className="block text-[10.5px] text-ink-2">
                                Lot tracking for FMCG, dairy &amp; pharmacy
                              </span>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={trackExpiry}
                              aria-label="Track Batch and Expiry (FEFO)"
                              onClick={() => setTrackExpiry((v) => !v)}
                              className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                trackExpiry ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-600"
                              }`}
                            >
                              <span
                                className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition-transform ${
                                  trackExpiry ? "translate-x-5" : "translate-x-0.5"
                                }`}
                              />
                            </button>
                          </div>

                          {trackExpiry ? (
                            <div className="space-y-2.5 border-t border-emerald-200/70 pt-2.5 dark:border-emerald-800/60">
                              <p className="text-[11px] text-ink-2">
                                Batch #, Mfg Date, Expiry, Manufacturer, Pack Size, Storage &amp; FSSAI are managed directly in the main form cards.
                              </p>

                              {/* Optional Pharmacy / Rx-Specific Details */}
                              <button
                                type="button"
                                aria-expanded={showPharmacyDetails}
                                onClick={() => setShowPharmacyDetails((v) => !v)}
                                className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-semibold text-ink transition hover:bg-bg"
                              >
                                <span>Pharmacy &amp; Rx Compliance (Optional)</span>
                                {showPharmacyDetails ? (
                                  <ChevronUp size={13} />
                                ) : (
                                  <ChevronDown size={13} />
                                )}
                              </button>

                              {showPharmacyDetails ? (
                                <div className="space-y-2.5 rounded-lg border border-line bg-surface p-2.5">
                                  <div className="flex flex-wrap gap-1.5">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                                      <input
                                        type="checkbox"
                                        checked={pharmacyRequiresRx}
                                        onChange={(e) => setPharmacyRequiresRx(e.target.checked)}
                                        className="rounded accent-amber-600"
                                      />
                                      Rx Required
                                    </label>
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200">
                                      <input
                                        type="checkbox"
                                        checked={pharmacyIsNarcotic}
                                        onChange={(e) => setPharmacyIsNarcotic(e.target.checked)}
                                        className="rounded accent-rose-600"
                                      />
                                      Schedule X
                                    </label>
                                  </div>

                                  <label className="block text-[11px] font-semibold text-ink">
                                    Salt / Composition
                                    <input
                                      value={pharmacyComposition}
                                      onChange={(e) => setPharmacyComposition(e.target.value)}
                                      placeholder="e.g. Paracetamol 500mg"
                                      className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2.5 text-xs font-normal text-ink outline-none focus:border-emerald-500"
                                    />
                                  </label>

                                  <div className="grid grid-cols-2 gap-2">
                                    <label className="block text-[11px] font-semibold text-ink">
                                      Schedule
                                      <select
                                        value={pharmacySchedule}
                                        onChange={(e) => setPharmacySchedule(e.target.value)}
                                        className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                      >
                                        <option value="OTC">OTC</option>
                                        <option value="Schedule H">Schedule H</option>
                                        <option value="Schedule H1">Schedule H1</option>
                                        <option value="Schedule X">Schedule X</option>
                                        <option value="Schedule G">Schedule G</option>
                                        <option value="AYUSH">AYUSH</option>
                                      </select>
                                    </label>
                                    <label className="block text-[11px] font-semibold text-ink">
                                      Dosage Form
                                      <select
                                        value={pharmacyDosageForm}
                                        onChange={(e) => setPharmacyDosageForm(e.target.value)}
                                        className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                      >
                                        <option value="Tablets">Tablets</option>
                                        <option value="Capsules">Capsules</option>
                                        <option value="Syrup / Suspension">Syrup</option>
                                        <option value="Injection / Vial">Injection</option>
                                        <option value="Ointment / Gel">Ointment</option>
                                        <option value="Drops (Eye/Ear)">Drops</option>
                                        <option value="Inhaler / Respules">Inhaler</option>
                                        <option value="Powder / Granules">Powder</option>
                                      </select>
                                    </label>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2">
                                    <label className="block text-[11px] font-semibold text-ink">
                                      Pack Size
                                      <input
                                        value={pharmacyPackSize}
                                        onChange={(e) => setPharmacyPackSize(e.target.value)}
                                        placeholder="10 Tabs / Strip"
                                        className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                      />
                                    </label>
                                    <label className="block text-[11px] font-semibold text-ink">
                                      DL / FSSAI No.
                                      <input
                                        value={pharmacyDrugLicense}
                                        onChange={(e) => setPharmacyDrugLicense(e.target.value)}
                                        placeholder="DL-20B-..."
                                        className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                      />
                                    </label>
                                  </div>

                                  <label className="block text-[11px] font-semibold text-ink">
                                    Manufacturer
                                    <input
                                      value={pharmacyManufacturer}
                                      onChange={(e) => setPharmacyManufacturer(e.target.value)}
                                      placeholder="Sun Pharma / Cipla"
                                      className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                    />
                                  </label>

                                  <label className="block text-[11px] font-semibold text-ink">
                                    Storage Condition
                                    <select
                                      value={pharmacyStorageCondition}
                                      onChange={(e) => setPharmacyStorageCondition(e.target.value)}
                                      className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                    >
                                      <option value="Room Temperature (< 25°C)">Room Temp (&lt; 25°C)</option>
                                      <option value="Cool Place (15°C - 20°C)">Cool Place (15–20°C)</option>
                                      <option value="Cold Storage / Refrigerate (2°C - 8°C)">Refrigerate (2–8°C)</option>
                                      <option value="Protect from Light & Moisture">Dry &amp; Dark Place</option>
                                    </select>
                                  </label>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* Fashion & Virtual Try-On Toggle */}
                      <div className="rounded-xl border border-orange-200/80 bg-orange-50/45 p-3 space-y-3 dark:border-orange-800/60 dark:bg-orange-950/25">
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <span className="block text-[12.5px] font-semibold text-ink">
                              Fashion &amp; Virtual Try-On
                            </span>
                            <span className="block text-[10.5px] text-ink-2">
                              Size guides, apparel colors &amp; AI Try-On
                            </span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={fashionModeEnabled}
                            aria-label="Fashion and Virtual Try-On"
                            onClick={() => setFashionModeEnabled((v) => !v)}
                            className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                              fashionModeEnabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-600"
                            }`}
                          >
                            <span
                              className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition-transform ${
                                fashionModeEnabled ? "translate-x-5" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>

                        {fashionModeEnabled ? (
                          <div className="space-y-2.5 border-t border-orange-200/70 pt-2.5 dark:border-orange-800/60">
                            <div>
                              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                                <span className="font-semibold text-ink">Size Guide</span>
                                <Link
                                  href="/products/size-guides"
                                  className="font-semibold text-accent hover:underline"
                                >
                                  Manage ↗
                                </Link>
                              </div>
                              <select
                                value={fashionSizeGuideId}
                                onChange={(e) => {
                                  const nextId = e.target.value;
                                  setFashionSizeGuideId(nextId);
                                  const g = sizeGuides.find((x) => x.id === nextId);
                                  if (g) {
                                    setFashionSizes(
                                      g.rows.map((r) => String(r[0] ?? "").trim()).filter(Boolean),
                                    );
                                  } else {
                                    setFashionSizes([]);
                                  }
                                }}
                                className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                              >
                                <option value="">
                                  {sizeGuides.length ? "Select a Size Guide" : "No active Size Guides"}
                                </option>
                                {sizeGuides.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name} ({g.rows.length} sizes)
                                  </option>
                                ))}
                              </select>
                            </div>

                            {availableSizes.length > 0 ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-semibold text-ink">Sizes</span>
                                  <div className="flex items-center gap-2 font-semibold">
                                    <button
                                      type="button"
                                      onClick={() => setFashionSizes(guideSizes)}
                                      className="text-accent hover:underline cursor-pointer"
                                    >
                                      All
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setFashionSizes([])}
                                      className="text-ink-3 hover:text-rose-600 cursor-pointer"
                                    >
                                      Clear
                                    </button>
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {availableSizes.map((sz) => {
                                    const selected = fashionSizes.includes(sz);
                                    return (
                                      <button
                                        key={sz}
                                        type="button"
                                        onClick={() =>
                                          setFashionSizes((prev) =>
                                            prev.includes(sz)
                                              ? prev.filter((item) => item !== sz)
                                              : [...prev, sz],
                                          )
                                        }
                                        className={`h-7 cursor-pointer rounded-full border px-2.5 text-[11px] font-semibold transition ${
                                          selected
                                            ? "border-accent bg-accent text-accent-ink"
                                            : "border-line bg-surface text-ink hover:bg-bg"
                                        }`}
                                      >
                                        {sz}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ) : null}

                            <div className="grid grid-cols-2 gap-2">
                              <label className="block text-[11.5px] font-semibold text-ink">
                                Audience
                                <select
                                  value={fashionGender}
                                  onChange={(e) =>
                                    setFashionGender(
                                      e.target.value as "Man" | "Women" | "Kid" | "Unisex",
                                    )
                                  }
                                  className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2 text-xs font-normal text-ink"
                                >
                                  <option value="Women">Women</option>
                                  <option value="Man">Man</option>
                                  <option value="Kid">Kid</option>
                                  <option value="Unisex">Unisex</option>
                                </select>
                              </label>

                              <label className="block text-[11.5px] font-semibold text-ink">
                                Try-On Zone
                                <select
                                  value={fashionTryOnZone}
                                  onChange={(e) =>
                                    setFashionTryOnZone(
                                      e.target.value as
                                        | "upper_body"
                                        | "lower_body"
                                        | "dress"
                                        | "outerwear",
                                    )
                                  }
                                  className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2 text-xs font-normal text-ink"
                                >
                                  <option value="upper_body">Upper Body</option>
                                  <option value="outerwear">Outerwear</option>
                                  <option value="dress">Dress / Full</option>
                                  <option value="lower_body">Lower / Shoes</option>
                                </select>
                              </label>
                            </div>

                            <label className="block text-[11.5px] font-semibold text-ink">
                              Colors (comma-separated)
                              <input
                                value={fashionColors}
                                onChange={(e) => setFashionColors(e.target.value)}
                                placeholder="Black, Ivory, Olive"
                                className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                              />
                            </label>

                            {!editingItem && expectedVariantCount > 0 ? (
                              <button
                                type="button"
                                onClick={generateFashionVariants}
                                className="flex h-8.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-[11.5px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                              >
                                <Layers size={13} />
                                Generate {expectedVariantCount} Sizes × Colors Variants
                              </button>
                            ) : null}

                            {/* Collapsible Extra Apparel Attributes */}
                            <button
                              type="button"
                              aria-expanded={showFashionAttrs}
                              onClick={() => setShowFashionAttrs((v) => !v)}
                              className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:bg-bg"
                            >
                              <span>Fabric, Fit &amp; Care Details</span>
                              {showFashionAttrs ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            </button>

                            {showFashionAttrs ? (
                              <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-2.5">
                                <label className="col-span-2 block text-[11px] font-semibold text-ink">
                                  Fabric
                                  <input
                                    value={fashionFabric}
                                    onChange={(e) => setFashionFabric(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                                <label className="block text-[11px] font-semibold text-ink">
                                  Fit Type
                                  <input
                                    value={fashionFitType}
                                    onChange={(e) => setFashionFitType(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                                <label className="block text-[11px] font-semibold text-ink">
                                  Pattern
                                  <input
                                    value={fashionPattern}
                                    onChange={(e) => setFashionPattern(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                                <label className="block text-[11px] font-semibold text-ink">
                                  Sleeve / Neck
                                  <input
                                    value={fashionSleeveNeck}
                                    onChange={(e) => setFashionSleeveNeck(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                                <label className="block text-[11px] font-semibold text-ink">
                                  Season
                                  <input
                                    value={fashionSeason}
                                    onChange={(e) => setFashionSeason(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                                <label className="col-span-2 block text-[11px] font-semibold text-ink">
                                  Care Instructions
                                  <input
                                    value={fashionCare}
                                    onChange={(e) => setFashionCare(e.target.value)}
                                    className="mt-1 h-8.5 w-full rounded-lg border border-line bg-bg px-2 text-xs font-normal text-ink"
                                  />
                                </label>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {/* Return & Refund Policy — Compact Segmented Switch */}
                    <div className="space-y-2.5 border-t border-line pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                          <RotateCcw size={13} className="text-accent" />
                          Return &amp; Refund Policy
                        </span>
                        <span className="text-[10.5px] font-medium text-ink-3 tabular-nums">
                          {prodIsReturnable
                            ? `Default ${returnsPolicy.returnWindowDays}d`
                            : "Final sale"}
                        </span>
                      </div>

                      <div
                        role="radiogroup"
                        aria-label="Product return and refund eligibility"
                        className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1"
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={prodIsReturnable}
                          onClick={() => setProdIsReturnable(true)}
                          className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-semibold transition ${
                            prodIsReturnable
                              ? "bg-accent text-accent-ink shadow-2xs"
                              : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          <RotateCcw size={12} />
                          Returnable
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={!prodIsReturnable}
                          onClick={() => setProdIsReturnable(false)}
                          className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[11.5px] font-semibold transition ${
                            !prodIsReturnable
                              ? "bg-rose-600 text-white shadow-2xs"
                              : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          <Ban size={12} />
                          Non-Returnable
                        </button>
                      </div>

                      {prodIsReturnable ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor="product-return-window-days"
                              className="shrink-0 text-[11.5px] font-medium text-ink-2"
                            >
                              Custom window
                            </label>
                            <div className="relative flex-1">
                              <input
                                id="product-return-window-days"
                                type="number"
                                min={1}
                                max={90}
                                value={prodReturnWindowDays}
                                onChange={(e) => setProdReturnWindowDays(e.target.value)}
                                placeholder={`${returnsPolicy.returnWindowDays}`}
                                className="num h-8.5 w-full rounded-lg border border-line bg-bg pl-2.5 pr-11 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                              />
                              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10.5px] text-ink-3">
                                days
                              </span>
                            </div>
                          </div>
                          {!returnsPolicy.enabled ? (
                            <p className="rounded-lg border border-amber-200/80 bg-amber-50/60 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
                              Store online returns are paused.{" "}
                              <Link
                                href="/online-store/settings?tab=returns"
                                className="font-semibold text-accent hover:underline"
                              >
                                Settings →
                              </Link>
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div
                          role="status"
                          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/80 px-2.5 py-2 text-[11px] text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/45 dark:text-rose-200"
                        >
                          <Ban size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
                          <span>Shoppers see a Non-Returnable badge (final sale).</span>
                        </div>
                      )}
                    </div>
                  </section>
                </aside>
              </div>

              {/* ===========================================================
                  FIXED STICKY BOTTOM SAVE BAR (Light & Dark Safe!)
                 =========================================================== */}
              <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md">
                {/* Left: Live Readiness / Summary Pill */}
                <div className="flex min-w-0 items-center gap-2.5 text-[12.5px]">
                  {missingHints.length === 0 ? (
                    <>
                      <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" />
                      <span className="truncate font-medium text-ink tabular-nums">
                        <strong>{activeTypeMeta.label}</strong>
                        {previewPrice > 0
                          ? ` · ${formatInr(Math.round(previewPrice * 100))}${prodType === "Weighted" ? "/kg" : ""}`
                          : ""}
                        {liveMarginPct !== null
                          ? ` · Margin ${liveMarginPct.toFixed(1)}%`
                          : ""}
                        {prodType === "Variable" && !editingItem && variants.length > 0
                          ? ` · ${variants.length} ${variants.length === 1 ? "variant" : "variants"}`
                          : ""}
                        {prodType === "Combo" && comboComponents.length > 0
                          ? ` · ${comboComponents.length} ${comboComponents.length === 1 ? "item" : "items"}`
                          : ""}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="size-2.5 shrink-0 rounded-full bg-amber-500" />
                      <span className="truncate text-ink-2">
                        Required:{" "}
                        <strong className="font-semibold text-ink">
                          {missingHints.join(", ")}
                        </strong>
                      </span>
                    </>
                  )}
                </div>

                {/* Right: Reset / Cancel + Save & Add Another + Primary CTA */}
                <div className="flex flex-wrap items-center gap-2">
                  {editingItem ? (
                    <button
                      type="button"
                      disabled={savingProduct}
                      onClick={cancelEditingProduct}
                      className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-line bg-bg px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={savingProduct}
                        onClick={() => void handleResetStudioForm()}
                        className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-line bg-bg px-3.5 text-[13px] font-medium text-ink-2 transition hover:bg-surface-muted hover:text-ink disabled:opacity-50"
                      >
                        Reset
                      </button>
                      <button
                        type="submit"
                        disabled={savingProduct}
                        onClick={() => {
                          saveAndAddAnotherRef.current = true;
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/35 bg-accent-soft px-4 text-[13px] font-semibold text-accent transition hover:border-accent hover:bg-accent/15 disabled:opacity-50"
                      >
                        <Plus size={15} />
                        Save &amp; Add Another
                      </button>
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={savingProduct}
                    onClick={() => {
                      saveAndAddAnotherRef.current = false;
                    }}
                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-60"
                  >
                    {savingProduct ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Check size={16} />
                    )}
                    {savingProduct
                      ? "Saving..."
                      : editingItem
                        ? "Save Changes"
                        : "Create Product"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })() : null}

      {/* =====================================================================
          VIEW 2: ALL PRODUCTS LIST
         ===================================================================== */}
      {view === "list" && !editingItem ? (
        <div className="space-y-4">
          <FilterPanel>
            <FilterSummaryBar
              contextPill={<span>Product Catalog</span>}
              metrics={[
                { value: shown.length, label: "shown" },
                { value: items.length, label: "total" },
                { value: availableCount, label: "available", highlight: true },
                ...(unavailableCount > 0 ? [{ value: unavailableCount, label: "unavailable" }] : []),
              ]}
              hasActiveFilters={
                Boolean(query.trim() || codeQuery.trim() || categoryFilter || brandFilter || stockFilter !== "all" || availabilityFilter !== "all")
              }
              onReset={() => {
                setQuery("");
                setCodeQuery("");
                setCategoryFilter("");
                setBrandFilter("");
                setStockFilter("all");
                setAvailabilityFilter("all");
                if (typeof window !== "undefined") {
                  const params = new URLSearchParams(window.location.search);
                  if (params.has("category") || params.has("category_id")) {
                    params.delete("category");
                    params.delete("category_id");
                    const qs = params.toString();
                    window.history.replaceState(null, "", qs ? `/products?${qs}` : "/products");
                  }
                }
              }}
              right={
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/products/labels"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:bg-bg"
                  >
                    <Tag size={13} className="text-emerald-600" />
                    Print labels
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkResult(null);
                      setBulkError(null);
                      setBulkTranslateOpen(true);
                    }}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink transition hover:bg-bg"
                  >
                    <Languages size={13} className="text-accent" />
                    Translate all items
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium hover:bg-bg"
                  >
                    <Printer size={13} />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const csv = [
                        "name,code,cost_paise,price_paise,brand,category,sub_category,unit,on_hand,is_available",
                        ...shown.map(
                          (item) =>
                            `"${item.name}",${item.sku},${item.cost_paise ?? 0},${item.selling_price_paise ?? 0},"${
                              item.brand ?? ""
                            }","${item.category ?? ""}","${item.sub_category ?? ""}","${item.unit_short ?? ""}",${
                              item.on_hand
                            },${item.is_available !== false}`,
                        ),
                      ].join("\n");
                      const blob = new Blob([csv], { type: "text/csv" });
                      const link = document.createElement("a");
                      link.href = URL.createObjectURL(blob);
                      link.download = "products-catalog.csv";
                      link.click();
                    }}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium hover:bg-bg"
                  >
                    <Download size={13} />
                    Excel / CSV
                  </button>
                  <Link
                    href="/products/import"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium hover:bg-bg"
                  >
                    <FileSpreadsheet size={13} />
                    Import
                  </Link>
                  <Link
                    href="/products/create"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95"
                  >
                    <Plus size={14} />
                    Create Product
                  </Link>
                </div>
              }
            />

            <FilterSearchRow
              value={query}
              onChange={setQuery}
              placeholder="Search by product name..."
              right={
                <input
                  value={codeQuery}
                  onChange={(event) => setCodeQuery(event.target.value)}
                  placeholder="Search by SKU / code..."
                  className="num h-9.5 w-44 rounded-xl border border-line bg-bg/60 px-3 text-xs text-ink outline-none placeholder:text-ink-3 focus:border-accent focus:bg-surface"
                />
              }
            />

            <FilterSegmentedTabs
              value={availabilityFilter}
              onChange={(id) => setAvailabilityFilter(id as typeof availabilityFilter)}
              tabs={[
                { id: "all", label: "All", count: items.length },
                { id: "available", label: "Available", count: availableCount },
                { id: "unavailable", label: "Unavailable", count: unavailableCount },
              ]}
            />

            <FilterControlsRow
              controls={
                <>
                  <select
                    value={categoryFilter}
                    onChange={(event) => setCategoryFilter(event.target.value)}
                    aria-label="Category"
                    className="h-8.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none"
                  >
                    <option value="">All Categories</option>
                    {parents.map((row) => (
                      <option key={row.id} value={row.name}>
                        {row.name}
                      </option>
                    ))}
                    <option value="__uncategorized__">Uncategorized</option>
                  </select>
                  <select
                    value={brandFilter}
                    onChange={(event) => setBrandFilter(event.target.value)}
                    aria-label="Brand"
                    className="h-8.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none"
                  >
                    <option value="">All Brands</option>
                    {brands.map((row) => (
                      <option key={row.id} value={row.name}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={stockFilter}
                    onChange={(e) => setStockFilter(e.target.value as "all" | "in" | "low" | "out")}
                    aria-label="Stock Level"
                    className="h-8.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none"
                  >
                    <option value="all">All Stock Levels</option>
                    <option value="in">In Stock (&gt; 0)</option>
                    <option value="low">Low Stock</option>
                    <option value="out">Out of Stock (0)</option>
                  </select>
                </>
              }
            />
          </FilterPanel>

          <ProductsVirtualTable
            paginatedShown={paginatedShown}
            totalShown={shown.length}
            safeProductsPage={safeProductsPage}
            productsPerPage={productsPerPage}
            setProductsPerPage={setProductsPerPage}
            setProductsPage={setProductsPage}
            openActionMenuId={openActionMenuId}
            setOpenActionMenuId={setOpenActionMenuId}
            onToggleAvailability={(item) => void handleToggleAvailability(item)}
            onPatchProduct={(itemId, body) =>
              void send(`/api/v1/catalog/own/products/${itemId}`, body, "PATCH")
            }
            onPrintLabel={(item) => setPrintLabelItem(item)}
            onEditProduct={startEditingProduct}
            onTranslateProduct={(item) => openSingleTranslateModal(item)}
            onDuplicateProduct={(item) => void handleDuplicateProduct(item)}
            onRequestDeleteProduct={(item) => setPendingDeleteItem(item)}
          />
        </div>
      ) : null}

      {/* =====================================================================
          VIEW 3: SHARED MASTER CATALOG
         ===================================================================== */}
      {view === "catalog" ? (
        sharedCatalogEnabled === false ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-sm">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl border border-line bg-surface-muted text-muted">
              <Package className="size-6" />
            </div>
            <h2 className="text-base font-semibold text-ink">Global Shared Catalog is not enabled</h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs text-muted">
              Global Shared Catalog is not enabled — integrate a catalog source in Super Admin to browse shared products.
            </p>
          </div>
        ) : sharedCatalogEnabled === true ? (
          <SharedCatalogBrowser storeId={storeId} />
        ) : (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center text-xs text-muted">
            Checking Shared Catalog availability...
          </div>
        )
      ) : null}

      {/* =====================================================================
          VIEW 4: CATEGORIES MANAGEMENT (matches /products layout)
         ===================================================================== */}
      {view === "categories" ? (
        <div className="space-y-4">
          <FilterPanel>
            <FilterSummaryBar
              contextPill={<span>Categories</span>}
              metrics={[
                { value: filteredCategoriesView.length, label: "shown" },
                { value: parents.length, label: "total" },
                {
                  value: parents.filter((c) => isCategoryAvailable(c)).length,
                  label: "available",
                  highlight: true,
                },
                {
                  value: parents.filter((c) => !isCategoryAvailable(c)).length,
                  label: "hidden",
                },
                { value: children.length, label: "sub-categories" },
              ]}
              hasActiveFilters={Boolean(catQuery.trim() || catStatusFilter !== "all")}
              onReset={() => {
                setCatQuery("");
                setCatStatusFilter("all");
              }}
              right={
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenCategoryImport ? (
                    <button
                      type="button"
                      onClick={onOpenCategoryImport}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
                    >
                      <Upload size={13} className="text-muted" />
                      Bulk Import
                    </button>
                  ) : null}
                  <Link
                    href="/products/categories/new"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                  >
                    <Plus size={14} />
                    Create Category
                  </Link>
                </div>
              }
            />

            <FilterSearchRow
              value={catQuery}
              onChange={setCatQuery}
              placeholder="Search by category name, code, or description..."
            />

            <FilterSegmentedTabs
              value={catStatusFilter}
              onChange={(id) => setCatStatusFilter(id as "all" | "active" | "inactive")}
              tabs={[
                { id: "all", label: "All", count: parents.length },
                {
                  id: "active",
                  label: "Available",
                  count: parents.filter((c) => isCategoryAvailable(c)).length,
                },
                {
                  id: "inactive",
                  label: "Hidden",
                  count: parents.filter((c) => !isCategoryAvailable(c)).length,
                },
              ]}
            />
          </FilterPanel>

          {/* Full-Width Categories Table */}
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-3">Code</th>
                    <th className="py-3 pr-4">Category Name</th>
                    <th className="py-3 pr-4">Description</th>
                    <th className="py-3 pr-4">Sub Categories</th>
                    <th
                      className="py-3 pr-4"
                      title="Controls availability across POS, Online Store, Kiosk & App"
                    >
                      <span className="inline-flex items-center">
                        Available
                        <InfoTooltip
                          side="bottom"
                          title="Channel Availability"
                          content="Controls availability across POS, Online Store, Kiosk & App"
                          className="normal-case tracking-normal"
                        />
                      </span>
                    </th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredCategoriesView.map((cat) => {
                    const subCount = children.filter((c) => c.parent_id === cat.id).length;
                    const isAvail = isCategoryAvailable(cat);
                    return (
                      <tr key={cat.id} className="transition hover:bg-bg/70">
                        <td className="num px-5 py-3.5 font-mono font-semibold text-accent">{cat.code}</td>
                        <td className="py-3.5 pr-4 font-semibold text-ink">
                          <span className="inline-flex items-center gap-2.5">
                            {cat.image ? (
                              <img
                                src={cat.image}
                                alt={cat.name}
                                className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
                              />
                            ) : (
                              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                                <FolderTree size={15} />
                              </span>
                            )}
                            <span>{cat.name}</span>
                          </span>
                        </td>
                        <td className="max-w-xs truncate py-3.5 pr-4 text-muted">{cat.description || "—"}</td>
                        <td className="py-3.5 pr-4">
                          <span className="num rounded-full bg-surface-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                            {subCount} sub
                          </span>
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isAvail}
                              aria-label={`Toggle availability for ${cat.name}`}
                              title={
                                isAvail
                                  ? "Controls availability across POS, Online Store, Kiosk & App — click to mark Unavailable"
                                  : "Controls availability across POS, Online Store, Kiosk & App — click to mark Available"
                              }
                              onClick={() => void handleToggleCategoryAvailability(cat)}
                              className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                isAvail ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"
                              }`}
                            >
                              <span
                                className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${
                                  isAvail
                                    ? "translate-x-5 rtl:-translate-x-5"
                                    : "translate-x-0.5 rtl:-translate-x-0.5"
                                }`}
                              />
                            </button>
                            <span
                              className={`text-[11px] font-semibold ${
                                isAvail ? "text-emerald-700 dark:text-emerald-300" : "text-muted"
                              }`}
                            >
                              {isAvail ? "ON" : "OFF"}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              isAvail
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "bg-surface-muted text-muted"
                            }`}
                          >
                            {isAvail ? "active" : "inactive"}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <Link
                              href={`/products/categories/${cat.id}/edit`}
                              aria-label={`Edit ${cat.name}`}
                              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent"
                            >
                              <Edit3 size={14} />
                            </Link>
                            <button
                              type="button"
                              aria-label={`Delete ${cat.name}`}
                              onClick={() => void remove(`/api/v1/catalog/own/categories/${cat.id}`)}
                              className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCategoriesView.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-muted">
                        No matching categories found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* =====================================================================
          VIEW 5: SUB CATEGORIES MANAGEMENT (matches /products layout)
         ===================================================================== */}
      {view === "subcategories" ? (
        <div className="space-y-4">
          <FilterPanel>
            <FilterSummaryBar
              contextPill={<span>Sub Categories</span>}
              metrics={[
                { value: filteredSubCategoriesView.length, label: "shown" },
                { value: children.length, label: "total" },
                { value: parents.length, label: "parents" },
                {
                  value: children.filter((c) => isCategoryAvailable(c)).length,
                  label: "available",
                  highlight: true,
                },
                {
                  value: children.filter((c) => !isCategoryAvailable(c)).length,
                  label: "hidden",
                },
              ]}
              hasActiveFilters={Boolean(subCatQuery.trim() || subCatParentFilter)}
              onReset={() => {
                setSubCatQuery("");
                setSubCatParentFilter("");
              }}
              right={
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/products/subcategories/new"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                  >
                    <Plus size={14} />
                    Create Sub Category
                  </Link>
                </div>
              }
            />

            <FilterSearchRow
              value={subCatQuery}
              onChange={setSubCatQuery}
              placeholder="Search by sub category name, code, or description..."
            />

            <FilterControlsRow
              controls={
                <select
                  aria-label="Filter by parent category"
                  value={subCatParentFilter}
                  onChange={(e) => setSubCatParentFilter(e.target.value)}
                  className="h-8.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none"
                >
                  <option value="">All Parent Categories</option>
                  {parents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              }
            />
          </FilterPanel>

          {/* Full-Width Sub Categories Table */}
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-3">Code</th>
                    <th className="py-3 pr-4">Sub Category</th>
                    <th className="py-3 pr-4">Parent Category</th>
                    <th className="py-3 pr-4">Description</th>
                    <th
                      className="py-3 pr-4"
                      title="Controls availability across POS, Online Store, Kiosk & App"
                    >
                      <span className="inline-flex items-center">
                        Available
                        <InfoTooltip
                          side="bottom"
                          title="Channel Availability"
                          content="Controls availability across POS, Online Store, Kiosk & App"
                          className="normal-case tracking-normal"
                        />
                      </span>
                    </th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredSubCategoriesView.map((sub) => {
                    const parentName = categories.find((c) => c.id === sub.parent_id)?.name ?? "—";
                    const isAvail = isCategoryAvailable(sub);
                    return (
                      <tr key={sub.id} className="transition hover:bg-bg/70">
                        <td className="num px-5 py-3.5 font-mono font-semibold text-accent">{sub.code}</td>
                        <td className="py-3.5 pr-4 font-semibold text-ink">
                          <div className="flex items-center gap-2.5">
                            {sub.image ? (
                              <img
                                src={sub.image}
                                alt={sub.name}
                                className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
                              />
                            ) : (
                              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                                <Layers size={14} />
                              </span>
                            )}
                            <span>{sub.name}</span>
                          </div>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[12px] font-semibold text-accent">
                            {parentName}
                          </span>
                        </td>
                        <td className="max-w-xs truncate py-3.5 pr-4 text-muted">{sub.description || "—"}</td>
                        <td className="py-3.5 pr-4">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isAvail}
                              aria-label={`Toggle availability for ${sub.name}`}
                              title={
                                isAvail
                                  ? "Controls availability across POS, Online Store, Kiosk & App — click to mark Unavailable"
                                  : "Controls availability across POS, Online Store, Kiosk & App — click to mark Available"
                              }
                              onClick={() => void handleToggleCategoryAvailability(sub)}
                              className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                isAvail ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"
                              }`}
                            >
                              <span
                                className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${
                                  isAvail
                                    ? "translate-x-5 rtl:-translate-x-5"
                                    : "translate-x-0.5 rtl:-translate-x-0.5"
                                }`}
                              />
                            </button>
                            <span
                              className={`text-[11px] font-semibold ${
                                isAvail ? "text-emerald-700 dark:text-emerald-300" : "text-muted"
                              }`}
                            >
                              {isAvail ? "ON" : "OFF"}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              isAvail
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "bg-surface-muted text-muted"
                            }`}
                          >
                            {isAvail ? "active" : "inactive"}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <Link
                              href={`/products/subcategories/${sub.id}/edit`}
                              aria-label={`Edit ${sub.name}`}
                              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent"
                            >
                              <Edit3 size={14} />
                            </Link>
                            <button
                              type="button"
                              aria-label={`Delete ${sub.name}`}
                              onClick={() => void remove(`/api/v1/catalog/own/categories/${sub.id}`)}
                              className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredSubCategoriesView.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-muted">
                        No matching sub categories found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

        </div>
      ) : null}

      {/* =====================================================================
          VIEW 6: BRANDS MANAGEMENT (matches /products layout)
         ===================================================================== */}
      {view === "brands" ? (
        <div className="space-y-4">
          <FilterPanel>
            <FilterSummaryBar
              contextPill={<span>Brands</span>}
              metrics={[
                { value: filteredBrandsView.length, label: "shown" },
                { value: brands.length, label: "total" },
                {
                  value: brands.filter((b) => isBrandAvailable(b)).length,
                  label: "available",
                  highlight: true,
                },
                {
                  value: brands.filter((b) => !isBrandAvailable(b)).length,
                  label: "hidden",
                },
                {
                  value: brands.filter((b) => Boolean(b.is_featured)).length,
                  label: "featured",
                },
              ]}
              hasActiveFilters={Boolean(brandQuery.trim() || brandStatusFilter !== "all")}
              onReset={() => {
                setBrandQuery("");
                setBrandStatusFilter("all");
              }}
              right={
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/products/brands/new"
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                  >
                    <Plus size={14} />
                    Create Brand
                  </Link>
                </div>
              }
            />

            <FilterSearchRow
              value={brandQuery}
              onChange={setBrandQuery}
              placeholder="Search by brand name, code, or description..."
            />

            <FilterSegmentedTabs
              value={brandStatusFilter}
              onChange={(id) => setBrandStatusFilter(id as "all" | "featured" | "active")}
              tabs={[
                { id: "all", label: "All", count: brands.length },
                {
                  id: "featured",
                  label: "Featured",
                  count: brands.filter((b) => Boolean(b.is_featured)).length,
                },
                {
                  id: "active",
                  label: "Available",
                  count: brands.filter((b) => isBrandAvailable(b)).length,
                },
              ]}
            />
          </FilterPanel>

          {/* Full-Width Brands Table */}
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-3">Brand</th>
                    <th className="py-3 pr-4">Code</th>
                    <th className="py-3 pr-4">Description</th>
                    <th className="py-3 pr-4">Featured</th>
                    <th
                      className="py-3 pr-4"
                      title="Controls availability across POS, Online Store, Kiosk & App"
                    >
                      <span className="inline-flex items-center">
                        Available
                        <InfoTooltip
                          side="bottom"
                          title="Channel Availability"
                          content="Controls availability across POS, Online Store, Kiosk & App"
                          className="normal-case tracking-normal"
                        />
                      </span>
                    </th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredBrandsView.map((brand) => {
                    const isAvail = isBrandAvailable(brand);
                    return (
                      <tr key={brand.id} className="transition hover:bg-bg/70">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            {brand.image ? (
                              <img
                                src={brand.image}
                                alt={brand.name}
                                className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
                              />
                            ) : (
                              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
                                {brand.name.slice(0, 2).toUpperCase()}
                              </span>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-ink">{brand.name}</p>
                              {brand.website ? (
                                <span className="block truncate text-[11px] text-muted">{brand.website}</span>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="num py-3.5 pr-4 font-mono text-xs font-semibold text-accent">
                          {brand.code || "—"}
                        </td>
                        <td className="max-w-xs truncate py-3.5 pr-4 text-muted">{brand.description || "—"}</td>
                        <td className="py-3.5 pr-4">
                          {brand.is_featured ? (
                            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                              Featured
                            </span>
                          ) : (
                            <span className="text-xs text-muted">Standard</span>
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isAvail}
                              aria-label={`Toggle availability for ${brand.name}`}
                              title={
                                isAvail
                                  ? "Controls availability across POS, Online Store, Kiosk & App — click to mark Unavailable"
                                  : "Controls availability across POS, Online Store, Kiosk & App — click to mark Available"
                              }
                              onClick={() => void handleToggleBrandAvailability(brand)}
                              className={`relative inline-flex h-5.5 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                isAvail ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-600"
                              }`}
                            >
                              <span
                                className={`inline-block size-4 rounded-full bg-white shadow-xs transition-transform ${
                                  isAvail
                                    ? "translate-x-5 rtl:-translate-x-5"
                                    : "translate-x-0.5 rtl:-translate-x-0.5"
                                }`}
                              />
                            </button>
                            <span
                              className={`text-[11px] font-semibold ${
                                isAvail ? "text-emerald-700 dark:text-emerald-300" : "text-muted"
                              }`}
                            >
                              {isAvail ? "ON" : "OFF"}
                            </span>
                          </div>
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              isAvail
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                : "bg-surface-muted text-muted"
                            }`}
                          >
                            {isAvail ? "active" : "inactive"}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <Link
                              href={`/products/brands/${brand.id}/edit`}
                              aria-label={`Edit ${brand.name}`}
                              className="inline-flex items-center justify-center rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-accent/40 hover:bg-accent-soft hover:text-accent"
                            >
                              <Edit3 size={14} />
                            </Link>
                            <button
                              type="button"
                              aria-label={`Delete ${brand.name}`}
                              onClick={() => void remove(`/api/v1/catalog/own/brands/${brand.id}`)}
                              className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredBrandsView.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-muted">
                        No matching brands found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* =====================================================================
          VIEW 7: UNITS MANAGEMENT (Dedicated /products/units/new & /[id]/edit per Q4)
         ===================================================================== */}
      {view === "units" ? (
        <div className="space-y-4">
          <section className="rounded-2xl border border-line bg-surface shadow-2xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h3 className="text-[15px] font-semibold text-ink">All Units ({filteredUnitsView.length})</h3>
                <p className="text-[12px] text-muted">Define weight, volume, and pack conversions across POS and purchasing</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                  <input
                    value={unitQuery}
                    onChange={(e) => setUnitQuery(e.target.value)}
                    placeholder="Search unit..."
                    className="h-9 w-44 rounded-xl border border-line bg-bg pr-3 pl-8 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <select
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value as "all" | "base" | "decimal")}
                  className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none"
                >
                  <option value="all">All Units</option>
                  <option value="base">Base Units</option>
                  <option value="decimal">Decimal Enabled</option>
                </select>
                <Link
                  href="/products/units/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  <Plus size={14} />
                  Add Unit
                </Link>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th className="px-5 py-3">Unit Name</th>
                    <th className="py-3 pr-4">Short Name</th>
                    <th className="py-3 pr-4">Base Conversion</th>
                    <th className="py-3 pr-4">Decimals</th>
                    <th className="py-3 pr-4">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredUnitsView.map((u) => (
                    <tr key={u.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-semibold text-ink">{u.name}</td>
                      <td className="num py-3.5 pr-4 font-mono font-semibold text-accent">{u.short_name}</td>
                      <td className="num py-3.5 pr-4 text-muted">
                        {u.operator ?? "*"} {u.operation_value ?? 1}
                      </td>
                      <td className="py-3.5 pr-4">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            u.allow_decimal ? "bg-accent-soft text-accent" : "bg-surface-muted text-muted"
                          }`}
                        >
                          {u.allow_decimal ? "Allowed" : "Whole only"}
                        </span>
                      </td>
                      <td className="py-3.5 pr-4">
                        <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold capitalize text-success">
                          {u.status ?? "active"}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex gap-1.5">
                          <Link
                            href={`/products/units/${u.id}/edit`}
                            title="Edit unit"
                            className="rounded-lg border border-line p-1.5 text-muted hover:bg-accent-soft hover:text-accent"
                          >
                            <Edit3 size={14} />
                          </Link>
                          <button
                            type="button"
                            title="Delete unit"
                            onClick={() => void remove(`/api/v1/catalog/own/units/${u.id}`)}
                            className="rounded-lg border border-line p-1.5 text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredUnitsView.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-muted">
                        No matching units found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}

      {/* =====================================================================
          VIEW 8: IMPORT PRODUCTS / IMPORT PRICES
          (Opening Stock moved to dedicated /products/opening Excel Import screen)
         ===================================================================== */}
      {view === "import" ? (
        <div className="space-y-5">
          <BulkProductImportPanel
            storeId={storeId}
            onImported={() => {
              if (storeId) void load(storeId);
            }}
          />
        </div>
      ) : null}

      {view === "prices" ? (
        <div className="space-y-5">
          <CsvBox
            mode="prices"
            title="Bulk CSV Price Update"
            hint="code,cost,retail_price"
            example={"code,cost,retail_price\nAMUL-MLK-1L,64,72"}
            onSubmit={(payload) =>
              void send("/api/v1/catalog/own/products/prices", payload)
            }
          />
        </div>
      ) : null}

      {/* =====================================================================
          VIEW 9: PRINT BARCODE LABELS STUDIO
         ===================================================================== */}
      {view === "labels" ? (
        <div className="space-y-5">
          <style>{`
            @media print {
              @page {
                size: ${
                  labelSize === "38x25"
                    ? "38mm 25mm"
                    : labelSize === "100x50"
                      ? "100mm 50mm"
                      : labelSize === "a4_24"
                        ? "A4 portrait"
                        : "50mm 25mm"
                };
                margin: ${labelSize === "a4_24" ? "6mm" : "0"};
              }
              aside, header, nav, .no-print {
                display: none !important;
              }
              body, main {
                background: #ffffff !important;
                margin: 0 !important;
                padding: 0 !important;
              }
              .products-labels-grid {
                display: ${labelSize === "a4_24" ? "grid" : "block"} !important;
                ${labelSize === "a4_24" ? "grid-template-columns: repeat(3, 1fr) !important; gap: 3mm !important;" : ""}
                margin: 0 !important;
                padding: 0 !important;
              }
              .products-label-card {
                ${
                  labelSize === "a4_24"
                    ? "width: auto !important; height: 34mm !important; break-inside: avoid !important; page-break-inside: avoid !important;"
                    : `width: ${labelSize === "38x25" ? "38mm" : labelSize === "100x50" ? "100mm" : "50mm"} !important; height: ${labelSize === "100x50" ? "50mm" : "25mm"} !important; page-break-after: always !important; break-after: page !important;`
                }
                box-sizing: border-box !important;
                border: none !important;
                border-radius: 0 !important;
                padding: 2mm !important;
                margin: 0 !important;
                overflow: hidden !important;
              }
            }
          `}</style>
          <section className="no-print flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex flex-wrap items-center gap-5 text-[13px] font-medium text-ink">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={labelShowStore}
                  onChange={(e) => setLabelShowStore(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
                <span>Show Store Name</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={labelShowPrice}
                  onChange={(e) => setLabelShowPrice(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
                <span>Show Retail Price</span>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-muted">Size:</span>
                <select
                  value={labelSize}
                  onChange={(e) => setLabelSize(e.target.value as "50x25" | "38x25" | "100x50" | "a4_24")}
                  className="h-9 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="50x25">50 × 25 mm</option>
                  <option value="38x25">38 × 25 mm</option>
                  <option value="100x50">100 × 50 mm</option>
                  <option value="a4_24">A4 (24-up)</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-muted">Copies per item:</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={labelCopies}
                  onChange={(e) => setLabelCopies(Math.max(1, Number(e.target.value || 1)))}
                  className="num h-9 w-16 rounded-xl border border-line bg-surface px-2.5 text-center text-[12.5px] font-semibold text-ink outline-none focus:border-accent"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/products/labels"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Barcode size={14} className="text-accent" />
                Thermal Barcode Studio &amp; WebUSB
              </Link>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Printer size={15} />
                Print Barcode Sheet
              </button>
            </div>
          </section>

          <section className="products-labels-grid grid gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 print:gap-2">
            {labels.flatMap((label) =>
              Array.from({ length: labelCopies }).map((_, idx) => (
                <article
                  key={`${label.sku}-${idx}`}
                  className="products-label-card flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center shadow-2xs print:break-inside-avoid print:shadow-none"
                >
                  {labelShowStore ? (
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                      {storeName || brandConfig.app_name}
                    </p>
                  ) : null}
                  <p className="mt-1 line-clamp-1 text-[14px] font-semibold text-slate-900">{label.name}</p>
                  {/* Real scanner-decodable Code-128B barcode SVG */}
                  <div className="my-2 flex items-center justify-center px-2">
                    {renderCode128Svg(label.sku || "00000000", 150, 40)}
                  </div>
                  <p className="num font-mono text-[12px] font-semibold tracking-[0.25em] text-slate-700">
                    {label.sku}
                  </p>
                  {labelShowPrice ? (
                    <p className="num mt-1.5 text-[14px] font-semibold text-slate-900">
                      MRP {formatInr(label.selling_price_paise)}
                    </p>
                  ) : null}
                </article>
              )),
            )}
          </section>
        </div>
      ) : null}

      {/* =====================================================================
          QUICK INLINE CREATION, PRINT LABEL, TRANSLATION & DELETE MODALS
         ===================================================================== */}
      <ProductsQuickCreateModal
        quickModal={quickModal}
        parents={parents}
        prodCategoryId={prodCategoryId}
        setProdCategoryId={setProdCategoryId}
        setProdSubCategoryId={setProdSubCategoryId}
        setProdBrandId={setProdBrandId}
        setProdUnitId={setProdUnitId}
        onSend={send}
        onClose={() => setQuickModal(null)}
      />

      <ProductsPrintLabelModal
        item={printLabelItem}
        storeName={storeName}
        brandAppName={brandConfig.app_name}
        labelSize={labelSize}
        setLabelSize={setLabelSize}
        labelCopies={labelCopies}
        setLabelCopies={setLabelCopies}
        labelShowStore={labelShowStore}
        setLabelShowStore={setLabelShowStore}
        labelShowPrice={labelShowPrice}
        setLabelShowPrice={setLabelShowPrice}
        labelPrintingBusy={labelPrintingBusy}
        onQueueThermal={() => void handleQueueThermalLabel()}
        onPrintQuick={printThermalQuickLabel}
        onClose={() => setPrintLabelItem(null)}
      />

      <ProductsTranslateModal
        item={translateItem}
        originalDescription={translateItem ? itemOriginalDescription(translateItem) : ""}
        translateLang={translateLang}
        onLanguageChange={handleTranslateLanguageChange}
        translatedName={translatedName}
        setTranslatedName={setTranslatedName}
        translatedDesc={translatedDesc}
        setTranslatedDesc={setTranslatedDesc}
        aiTranslating={aiTranslating}
        savingTranslation={savingTranslation}
        onRunAiTranslate={() => void handleRunAiTranslate()}
        onSaveTranslation={() => void handleSaveTranslation()}
        onClose={() => setTranslateItem(null)}
      />

      <ProductsBulkTranslateModal
        open={bulkTranslateOpen}
        itemsCount={items.length}
        bulkTranslateLang={bulkTranslateLang}
        onChangeLang={(nextLang) => {
          setBulkTranslateLang(nextLang);
          setBulkResult(null);
          setBulkError(null);
        }}
        bulkOverwrite={bulkOverwrite}
        setBulkOverwrite={setBulkOverwrite}
        bulkTranslating={bulkTranslating}
        bulkResult={bulkResult}
        onRunBulkTranslate={() => void handleRunBulkTranslate()}
        onClose={() => setBulkTranslateOpen(false)}
      />

      <ProductsDeleteModal
        item={pendingDeleteItem}
        onCancel={() => setPendingDeleteItem(null)}
        onConfirmDelete={(targetId) => {
          setPendingDeleteItem(null);
          void remove(`/api/v1/catalog/own/products/${targetId}`);
        }}
      />
      {aiEntityModal ? (
        <EntityAiImageModal
          open={true}
          entityType={aiEntityModal.entityType}
          entityId={aiEntityModal.entityId}
          entityName={aiEntityModal.entityName}
          onApplied={(url) => {
            if (aiEntityModal.entityType === "brand") {
              setBrandImageDraft(url);
            } else {
              setCategoryImageDraft(url);
            }
          }}
          onCreditsUpdated={(credits, unlimited) => {
            setAiStatus((prev) => ({
              ...prev,
              creditsLeft: credits,
              unlimited: isUnlimitedAiCredits(credits, unlimited),
            }));
          }}
          onClose={() => setAiEntityModal(null)}
        />
      ) : null}
    </div>
  );
}

"use client";

import { formatInr } from "@selfx/types";
import { confirmAction, promptAction, useBrandConfig } from "@selfx/ui";
import { PosReportsModal } from "./components/pos-reports-modal";
import {
  AlertCircle,
  Banknote,
  BarChart3,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  Filter,
  Flame,
  Folder,
  Gift,
  Globe,
  Home,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  Package,
  Pause,
  Phone,
  Plug,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Scale,
  ScanLine,
  ScreenShare,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Store,
  Sun,
  Tag,
  Ticket,
  Trash2,
  TrendingUp,
  Truck,
  Undo2,
  UserPlus,
  Users,
  Volume2,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { escHtml, printThermalReceipt, ReceiptData, ReceiptModal } from "../../components/receipt-modal";
import { PinVerificationModal } from "./components/pin-verification-modal";
import { PosPickerDrawer } from "./components/picker-drawer";
import { PosSyncStatusPopover } from "./components/sync-status-popover";
import { CancelOrderModal, type CancelOrderTarget } from "../../components/cancel-order-modal";
import { claimOrderAnnouncement, useToast } from "../../components/pos-toast";
import QRCode from "qrcode";
import { PasswordGate } from "../password-gate";
import {
  checkAgentStatus,
  pushOfflineEscPosToLocalAgent,
  pushPrintJobsDirect,
  usePrintJobPoller,
  type PrintJobItem,
} from "../lib/print-transport";
import {
  normalizePaperWidthMm,
  paperWidthToPrintCss,
  type PaperWidthMm,
} from "../lib/shared-receipt-renderer";
import { useSmartPoll } from "../lib/use-smart-poll";
import {
  type ScaleSerialConfig,
  type WeighingScaleConfig,
  loadScaleSerialConfig,
  loadWeighingScaleConfig,
  normalizeWeighingScaleConfig,
  parseScaleBarcode as parseScaleBarcodeWithConfig,
  parseWeightFromSerialLine,
  saveScaleSerialConfig,
  saveWeighingScaleConfig,
  unescapeSerialCommand,
} from "../lib/weighing-scale";
import {
  cacheCatalogLocally,
  loadCachedCatalog,
  loadPosSettings,
  getEffectiveAvailable,
  isItemOutOfStock,
  playPosSound,
  posDb,
  printCreditNoteSlipWindow,
  printHeldEstimateWindow,
  printKioskHandoverReceiptWindow,
  printOrderReceiptWindow,
  printPackingSlipWindow,
  printScaleLabelWindow,
  printShiftReportWindow,
  printVoidSlipWindow,
  readOutbox,
  saveOutbox,
} from "./pos-helpers";
import {
  PosKioskHandoverModal,
  PosPrintStatusOverlays,
  PosUpiQrModal,
  PosVariantPickerModal,
} from "./pos-receipt-modal";
import { PosReturnPanel, PosSettingsPanel } from "./pos-settings-return-panels";
import {
  PosScaleModal,
  PosShiftPanel,
  PosWeightPadModal,
} from "./pos-shift-modals";
import {
  defaultPosSettings,
  POS_SETTINGS_KEY,
  type GiftCardLookupCard,
  type GroupedCatalogItem,
  type HeldDraft,
  type HeldDraftMeta,
  type Item,
  type ItemBatch,
  type KioskQrReceipt,
  type KioskQrResult,
  type LastCreditNote,
  type LastVoidSlip,
  type ParkedSale,
  type PosPriceList,
  type PosPriceListItem,
  type PosQuoteData,
  type PosSettings,
  type PrinterLifecycleState,
  type PrintStatusBanner,
  type ReturnSale,
  type ShiftSummary,
  type SoundTone,
  type VariantModalGroup,
} from "./pos-types";
import { PosVirtualCatalogGrid } from "./pos-virtual-catalog";

type PosRecommendationRule = {
  id: string;
  trigger_type: "item" | "category" | "cart_value" | "always";
  trigger_item_id: string | null;
  trigger_category_id: string | null;
  trigger_category_name?: string | null;
  trigger_category?: { id: string; name?: string | null } | null;
  min_cart_paise?: number | null;
  headline?: string | null;
  hide_out_of_stock?: boolean | null;
  rule_kind?: "upsell" | "recommended" | "popular" | null;
  channels?: string[] | Record<string, boolean> | null;
  show_pos?: boolean;
  show_in_pos?: boolean;
  suggested_item_ids?: string[];
  suggested_items?: Array<{ id: string }>;
  is_active?: boolean;
  priority?: number;
};

function isPosRuleActive(rule: PosRecommendationRule): boolean {
  if (rule.is_active === false) return false;
  if (Array.isArray(rule.channels)) {
    return rule.channels.some((c) => String(c).toLowerCase() === "pos");
  }
  if (rule.channels && typeof rule.channels === "object") {
    return (rule.channels as Record<string, boolean>).pos !== false;
  }
  if (typeof rule.show_pos === "boolean") return rule.show_pos;
  if (typeof rule.show_in_pos === "boolean") return rule.show_in_pos;
  return true;
}

type OfflineGlobalTaxRate = {
  name: string;
  rate_bps: number;
  mode: "inclusive" | "exclusive" | "inherit";
};

type OfflineTaxConfig = {
  taxEnabled: boolean;
  taxScope: "global" | "per_product";
  globalTaxRates: OfflineGlobalTaxRate[];
  gstPricingMode: "inclusive" | "exclusive";
  roundToRupee: boolean;
  isCompositionDealer: boolean;
  defaultGstBps: number;
  storeStateCode: string;
};

type ItemTaxMeta = {
  gst_bps: number | null;
  cess_bps: number;
  hsn: string | null;
};

const POS_TAX_CONFIG_KEY = "selfx.pos.tax_config.v1";
const POS_ITEM_TAX_META_KEY = "selfx.pos.item_tax_meta.v1";

const DEFAULT_OFFLINE_TAX_CONFIG: OfflineTaxConfig = {
  taxEnabled: true,
  taxScope: "per_product",
  globalTaxRates: [],
  gstPricingMode: "inclusive",
  roundToRupee: false,
  isCompositionDealer: false,
  defaultGstBps: 0,
  storeStateCode: "",
};

function normalizeOfflineGlobalTaxRates(raw: unknown): OfflineGlobalTaxRate[] {
  if (!Array.isArray(raw)) return [];
  const out: OfflineGlobalTaxRate[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const name = String(rec.name ?? "").trim().slice(0, 40);
    if (!name) continue;
    const rateBps =
      rec.rate_bps != null && Number.isFinite(Number(rec.rate_bps))
        ? Math.min(10000, Math.max(0, Math.round(Number(rec.rate_bps))))
        : rec.rate_percent != null && Number.isFinite(Number(rec.rate_percent))
          ? Math.min(10000, Math.max(0, Math.round(Number(rec.rate_percent) * 100)))
          : 0;
    const rawMode = String(rec.mode ?? "inherit").toLowerCase();
    const mode: "inclusive" | "exclusive" | "inherit" =
      rawMode === "inclusive" || rawMode === "exclusive" ? rawMode : "inherit";
    out.push({ name, rate_bps: rateBps, mode });
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * Remove only individually server-acknowledged outbox entries from IndexedDB (`HIGH-06`),
 * preserving any new offline sales queued while sync was in flight.
 */
async function removeAckedOutboxItems(clientUuids: string[]): Promise<void> {
  const uniqueIds = Array.from(
    new Set(clientUuids.filter((id) => typeof id === "string" && id.trim() !== "")),
  );
  if (uniqueIds.length === 0) return;
  const db = await posDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    for (const id of uniqueIds) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function PosScreen() {
  const brandConfig = useBrandConfig();
  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<Record<string, number>>({});
  const [linePrices, setLinePrices] = useState<Record<string, { paise: number; label: string }>>({});
  const [lineBatches, setLineBatches] = useState<Record<string, string>>({});
  const [openBatchPickerId, setOpenBatchPickerId] = useState<string | null>(null);
  // Multi-Tier Channel & B2B/Bulk Price Lists (strictly no VIP/Loyalty tiers)
  const [priceLists, setPriceLists] = useState<PosPriceList[]>([]);
  const [activePriceListId, setActivePriceListId] = useState<string>("");
  const [autoSwitchedPriceList, setAutoSwitchedPriceList] = useState<boolean>(false);
  const [priceListItems, setPriceListItems] = useState<PosPriceListItem[]>([]);
  // Live POS Quote (auto-applied BOGO / Slab / Happy-Hour promotions)
  const [liveQuote, setLiveQuote] = useState<PosQuoteData | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  // Cached store tax config & per-SKU GST/Cess metadata for accurate offline GST & round-off (`CRIT-19`)
  const [offlineTaxConfig, setOfflineTaxConfig] = useState<OfflineTaxConfig>(() => {
    if (typeof window === "undefined") return DEFAULT_OFFLINE_TAX_CONFIG;
    try {
      const raw = window.localStorage.getItem(POS_TAX_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OfflineTaxConfig>;
        return {
          taxEnabled: parsed.taxEnabled !== false,
          taxScope: parsed.taxScope === "global" ? "global" : "per_product",
          globalTaxRates: normalizeOfflineGlobalTaxRates(parsed.globalTaxRates),
          gstPricingMode: parsed.gstPricingMode === "exclusive" ? "exclusive" : "inclusive",
          roundToRupee: Boolean(parsed.roundToRupee),
          isCompositionDealer: Boolean(parsed.isCompositionDealer),
          defaultGstBps: Math.max(0, Math.round(Number(parsed.defaultGstBps ?? 0) || 0)),
          storeStateCode: typeof parsed.storeStateCode === "string" ? parsed.storeStateCode : "",
        };
      }
    } catch {
      // Ignore malformed localStorage cache
    }
    return DEFAULT_OFFLINE_TAX_CONFIG;
  });
  const [itemTaxMeta, setItemTaxMeta] = useState<Record<string, ItemTaxMeta>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const raw = window.localStorage.getItem(POS_ITEM_TAX_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, ItemTaxMeta>;
        return parsed && typeof parsed === "object" ? parsed : {};
      }
    } catch {
      // Ignore malformed localStorage cache
    }
    return {};
  });

  const activePriceList = useMemo(
    () => priceLists.find((pl) => pl.id === activePriceListId) ?? null,
    [priceLists, activePriceListId],
  );

  const resolvePriceListTier = (itemId: string, qty: number): PosPriceListItem | null => {
    if (!activePriceListId || priceListItems.length === 0) return null;
    const effectiveQty = Math.max(1, qty || 1);
    let best: PosPriceListItem | null = null;
    for (const row of priceListItems) {
      if (row.store_item_id !== itemId) continue;
      if (Number(row.min_qty) <= effectiveQty) {
        if (!best || Number(row.min_qty) > Number(best.min_qty)) {
          best = row;
        }
      }
    }
    return best;
  };

  const effectivePricePaise = (item: Item) => {
    if (linePrices[item.id]) return linePrices[item.id].paise;
    const tier = resolvePriceListTier(item.id, lines[item.id] ?? 1);
    if (tier && tier.selling_price_paise > 0) return tier.selling_price_paise;
    return item.paise;
  };

  const getSelectedBatch = (item: Item): ItemBatch | null => {
    const active = (item.batches ?? []).filter((b) => (b.status ?? "active") === "active" && b.qty_remaining > 0);
    if (active.length === 0) return null;
    const chosenId = lineBatches[item.id];
    if (chosenId) {
      const found = active.find((b) => b.id === chosenId);
      if (found) return found;
    }
    return active[0];
  };
  const [catalog, setCatalog] = useState<Item[]>([]);
  const [posRecommendationRules, setPosRecommendationRules] = useState<PosRecommendationRule[]>([]);
  const [activeTerminalId, setActiveTerminalId] = useState("");
  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState("Counter");
  const [storeLogoUrl, setStoreLogoUrl] = useState<string>("");
  const [storeDarkLogoUrl, setStoreDarkLogoUrl] = useState<string>("");
  const [logoWidthPx, setLogoWidthPx] = useState<number>(40);
  const [showStoreNameWithLogo, setShowStoreNameWithLogo] = useState<boolean>(true);
  const [stores, setStores] = useState<{ id: string; name: string; code: string }[]>([]);
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftSummary, setShiftSummary] = useState<ShiftSummary | null>(null);
  const [shiftLoading, setShiftLoading] = useState(false);
  const [variantModalGroup, setVariantModalGroup] = useState<{
    parentName: string;
    image?: string | null;
    category?: string | null;
    variants: Item[];
  } | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [variantQty, setVariantQty] = useState<number>(1);
  const [selectedScaleItemId, setSelectedScaleItemId] = useState<string>("");
  const [scaleQuery, setScaleQuery] = useState("");
  const [scaleManual, setScaleManual] = useState("");
  const [scaleConfig, setScaleConfig] = useState<WeighingScaleConfig>(() => loadWeighingScaleConfig());
  const [serialConfig, setSerialConfig] = useState<ScaleSerialConfig>(() => loadScaleSerialConfig());
  const [scaleSettingsOpen, setScaleSettingsOpen] = useState(false);
  const [cashRupees, setCashRupees] = useState("");
  const [cashReason, setCashReason] = useState("");
  const [receipt, setReceipt] = useState<string | null>(null);
  const [receiptTone, setReceiptTone] = useState<"ok" | "error">("ok");
  const [lastSaleId, setLastSaleId] = useState<string | null>(null);
  const [lastSaleNumber, setLastSaleNumber] = useState<string | null>(null);
  const [lastVoidSlip, setLastVoidSlip] = useState<{
    saleId: string;
    saleNumber: string;
    reason: string;
    voidedAt: string;
  } | null>(null);
  const [lastCreditNote, setLastCreditNote] = useState<{
    creditNoteNumber: string;
    originalInvoice: string;
    itemName: string;
    qty: number;
    amountPaise: number;
    reason: string;
    createdAt: string;
  } | null>(null);
  const [printerLifecycle, setPrinterLifecycle] = useState<{
    autoPrintReturn: boolean;
    autoPrintShiftZ: boolean;
    autoPrintVoid: boolean;
    paperWidth: "80mm" | "58mm";
    posPaperMm: PaperWidthMm;
    packingSlipPaperMm: PaperWidthMm;
    onlinePaperMm: PaperWidthMm;
  }>({
    autoPrintReturn: true,
    autoPrintShiftZ: true,
    autoPrintVoid: false,
    paperWidth: "80mm",
    posPaperMm: 80,
    packingSlipPaperMm: 80,
    onlinePaperMm: 80,
  });
  const [kioskQrModalOpen, setKioskQrModalOpen] = useState(false);
  const [kioskQrInput, setKioskQrInput] = useState("");
  const [kioskQrBusy, setKioskQrBusy] = useState(false);
  const [kioskQrResult, setKioskQrResult] = useState<{
    status: "verified" | "already_redeemed" | "payment_required" | "error";
    qrCode: string;
    message: string;
    validatedAt?: string;
    validatedBy?: string;
    agentOnline?: boolean;
    receipt?: {
      order_id?: string;
      order_number: string;
      token_number?: string | number | null;
      display_token?: string | null;
      store_name?: string;
      store_address?: string;
      store_phone?: string;
      customer_name?: string | null;
      customer_phone?: string | null;
      date?: string;
      validated_at?: string;
      validated_by?: string;
      lines: Array<{ name: string; qty: number; price: number; total: number; checked?: boolean }>;
      subtotal_paise: number;
      discount_paise?: number;
      total_paise: number;
      payment_method?: string;
      payment_status?: string;
      auto_print?: boolean;
      open_drawer?: boolean;
      print_serving_checklist?: boolean;
      stamp_text?: string;
      qr_code?: string;
    };
  } | null>(null);
  const [printStatus, setPrintStatus] = useState<{ type: "queued" | "success" | "error"; message: string } | null>(null);
  const [printFallbackPrompt, setPrintFallbackPrompt] = useState<string | null>(null);
  const [printFallbackSaleId, setPrintFallbackSaleId] = useState<string | null>(null);
  const [returnNumber, setReturnNumber] = useState("");
  const [returnSale, setReturnSale] = useState<{
    id: string;
    lines: { id: string; name: string; qty: string; unit_price_paise?: number; line_total_paise?: number }[];
  } | null>(null);
  const [exchangeReturnQtys, setExchangeReturnQtys] = useState<Record<string, number>>({});
  const [customer, setCustomer] = useState<{
    id: string;
    name: string;
    phone_e164?: string | null;
    email?: string | null;
    gstin?: string | null;
    loyalty_points?: number;
    price_list_id?: string | null;
  } | null>(null);
  const [quickIds, setQuickIds] = useState<string[]>([]);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerQuickAddMode, setCustomerQuickAddMode] = useState(false);
  const [quickCustName, setQuickCustName] = useState("");
  const [quickCustPhone, setQuickCustPhone] = useState("");
  const [quickCustEmail, setQuickCustEmail] = useState("");
  const [quickCustGstin, setQuickCustGstin] = useState("");
  const [quickCustSaving, setQuickCustSaving] = useState(false);
  const [quickCustError, setQuickCustError] = useState<string | null>(null);
  const [loyaltyPoints, setLoyaltyPoints] = useState("");
  const [discountRupees, setDiscountRupees] = useState("");
  const [discountMode, setDiscountMode] = useState<"rupees" | "percent">("rupees");
  const [discountReason, setDiscountReason] = useState("");
  const [clientUuid, setClientUuid] = useState(() => crypto.randomUUID());
  const [holds, setHolds] = useState<HeldDraft[]>([]);
  const [panel, setPanel] = useState<null | "shift" | "customer" | "pay" | "return" | "today" | "holds" | "settings" | "pos-orders">(null);
  const [mobilePane, setMobilePane] = useState<"catalog" | "cart">("catalog");
  const [posOrders, setPosOrders] = useState<any[]>([]);
  const [posOrdersLoading, setPosOrdersLoading] = useState(false);
  const [posOrdersTab, setPosOrdersTab] = useState<"orders" | "held" | "cancelled">("orders");
  const [cancelTarget, setCancelTarget] = useState<CancelOrderTarget | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [settings, setSettings] = useState<PosSettings>(defaultPosSettings);
  const [receiptFooter, setReceiptFooter] = useState("");
  const [category, setCategory] = useState("all");
  const [popularOnly, setPopularOnly] = useState(false);
  const [showPopularInPos, setShowPopularInPos] = useState(true);
  const [brand, setBrand] = useState("all");
  const [categories, setCategories] = useState<string[]>([]);
  const [brands, setBrands] = useState<string[]>([]);
  const [customers, setCustomers] = useState<{
    id: string;
    name: string;
    phone_e164?: string | null;
    email?: string | null;
    gstin?: string | null;
    loyalty_points?: number;
    price_list_id?: string | null;
  }[]>([]);
  const [todayPaise, setTodayPaise] = useState(0);
  const [tenderRupees, setTenderRupees] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "upi" | "card" | "other" | "upi_qr" | "gift_voucher">("cash");
  const [giftVoucherEnabled, setGiftVoucherEnabled] = useState(true);
  // Gift Card single-tender lookup state
  const [giftCardCode, setGiftCardCode] = useState("");
  const [giftCardPin, setGiftCardPin] = useState("");
  const [giftCardChecking, setGiftCardChecking] = useState(false);
  const [giftCardInfo, setGiftCardInfo] = useState<GiftCardLookupCard | null>(null);
  const [giftCardError, setGiftCardError] = useState<string | null>(null);
  const [giftCardRequiresPin, setGiftCardRequiresPin] = useState(false);
  const [upiQrModalOpen, setUpiQrModalOpen] = useState(false);
  const [upiQrError, setUpiQrError] = useState<string | null>(null);
  const [posQrProvider, setPosQrProvider] = useState("phonepe");
  const [qrTimerSeconds, setQrTimerSeconds] = useState(300);
  const [activeGateways, setActiveGateways] = useState<string[]>([]);
  const [isSplitTender, setIsSplitTender] = useState(false);
  const [splitPayments, setSplitPayments] = useState<
    {
      method: "cash" | "upi" | "card" | "gift_voucher" | "other";
      amountRupees: string;
      giftCardCode?: string;
      giftCardPin?: string;
      giftCardInfo?: GiftCardLookupCard | null;
      giftCardError?: string | null;
      giftCardChecking?: boolean;
    }[]
  >([
    { method: "cash", amountRupees: "" },
    { method: "upi", amountRupees: "" },
  ]);
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [rejectedSyncCount, setRejectedSyncCount] = useState<number>(0);
  const [syncingOutbox, setSyncingOutbox] = useState<boolean>(false);
  const [pickerDrawer, setPickerDrawer] = useState<null | "category" | "brand" | "branch">(null);
  const [openingRupees, setOpeningRupees] = useState("0");
  const [countedRupees, setCountedRupees] = useState("");
  const [noteCounts, setNoteCounts] = useState<Record<number, string>>({});
  const [page, setPage] = useState(1);
  const [storeUpiVpa, setStoreUpiVpa] = useState<string>("");
  const [storePayeeName, setStorePayeeName] = useState<string>("");
  const [posUpiQrUrl, setPosUpiQrUrl] = useState<string | null>(null);
  const [activePosTxnId, setActivePosTxnId] = useState<string | null>(null);
  const [qrGenerating, setQrGenerating] = useState(false);
  const [autoCaptureSuccess, setAutoCaptureSuccess] = useState(false);

  useEffect(() => {
    void fetch("/api/v1/tenant/operating-profile", { credentials: "include", headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!body?.data) return;
        const enabled = body.data.gift_voucher_enabled !== false;
        setGiftVoucherEnabled(enabled);
        if (!enabled) {
          setPayMethod((cur) => (cur === "gift_voucher" ? "cash" : cur));
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const loaded = loadPosSettings();
    setSettings(loaded);
    setPayMethod(loaded.defaultPayMethod);
    const loadedScale = normalizeWeighingScaleConfig(loaded.weighingScale ?? loadWeighingScaleConfig());
    setScaleConfig(loadedScale);
    setSerialConfig(loadScaleSerialConfig());

    const onScaleChanged = (event: Event) => {
      const detail = (event as CustomEvent<WeighingScaleConfig>).detail;
      if (detail) {
        setScaleConfig(normalizeWeighingScaleConfig(detail));
      } else {
        setScaleConfig(loadWeighingScaleConfig());
      }
    };
    window.addEventListener("selfx-scale-config-changed", onScaleChanged);
    return () => window.removeEventListener("selfx-scale-config-changed", onScaleChanged);
  }, []);

  async function switchBranch(newStoreId: string) {
    if (newStoreId === storeId) return;
    const token = csrf();
    await fetch("/api/v1/auth/switch-store", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token,
      },
      body: JSON.stringify({ store_id: newStoreId }),
    });
    window.location.reload();
  }

  function updateSettings(patch: Partial<PosSettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(POS_SETTINGS_KEY, JSON.stringify(next));
      if (storeId) {
        void fetch(`/api/v1/stores/${storeId}/receipt`, {
          method: "PUT",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
          body: JSON.stringify({ receipt_footer: receiptFooter, pos_settings: next }),
        });
      }
      return next;
    });
  }

  function showNotice(msg: string | null, tone: "ok" | "error" = "ok") {
    setReceipt(msg);
    setReceiptTone(tone);
    if (msg) {
      showToast(msg, tone);
    }
  }

  const { showToast } = useToast();
  const [activeReceipt, setActiveReceipt] = useState<ReceiptData | null>(null);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [reportsModalOpen, setReportsModalOpen] = useState(false);
  const [loadingReceiptModal, setLoadingReceiptModal] = useState(false);

  async function openPosReceipt(saleId: string) {
    setReceiptModalOpen(true);
    setLoadingReceiptModal(true);
    try {
      const response = await fetch(`/api/v1/sales/${saleId}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (response.ok) {
        const body = (await response.json()) as { data: ReceiptData };
        setActiveReceipt({
          ...body.data,
          order_type: "In-Store",
        });
      }
    } finally {
      setLoadingReceiptModal(false);
    }
  }

  async function printSaleInBrowser(saleId: string) {
    try {
      const receiptRes = await fetch(`/api/v1/sales/${saleId}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (receiptRes.ok) {
        const receiptBody = (await receiptRes.json()) as { data: ReceiptData };
        const fullReceipt: ReceiptData = { ...receiptBody.data, order_type: "In-Store" };
        setActiveReceipt(fullReceipt);
        printThermalReceipt(fullReceipt, printerLifecycle.paperWidth);
      } else {
        await openPosReceipt(saleId);
      }
    } catch {
      await openPosReceipt(saleId);
    }
  }

  useEffect(() => {
    const syncBrand = () => {
      try {
        const l = window.localStorage.getItem("selfx.logo") ?? "";
        const d = window.localStorage.getItem("selfx.logo_dark") ?? "";
        const w = Number(window.localStorage.getItem("selfx.logo_width_px") || "40");
        const sn = window.localStorage.getItem("selfx.logo_show_name");
        if (l) setStoreLogoUrl(l);
        if (d) setStoreDarkLogoUrl(d);
        if (Number.isFinite(w) && w >= 24) setLogoWidthPx(w);
        if (sn !== null) setShowStoreNameWithLogo(sn !== "0");
      } catch {}
    };
    syncBrand();
    const onLogoEvt = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail === "object") {
        if ("logoUrl" in detail) setStoreLogoUrl(detail.logoUrl || "");
        if ("darkLogoUrl" in detail) setStoreDarkLogoUrl(detail.darkLogoUrl || "");
        if ("logoWidthPx" in detail) setLogoWidthPx(Number(detail.logoWidthPx) || 40);
        if ("showStoreNameWithLogo" in detail) setShowStoreNameWithLogo(detail.showStoreNameWithLogo !== false);
      } else {
        syncBrand();
      }
    };
    window.addEventListener("selfx-logo-changed", onLogoEvt);
    window.addEventListener("storage", syncBrand);

    void (async () => {
      const me = await fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } });
      if (!me.ok) return;
      const body = (await me.json()) as {
        data?: {
          logo_url?: string | null;
          logo_dark_url?: string | null;
          logo_width_px?: number | null;
          show_store_name_with_logo?: boolean | null;
          store?: { id: string; name: string };
          stores?: { id: string; name: string; code: string }[];
          current_terminal?: { id: string } | null;
        };
      };
      const id = body.data?.store?.id;
      if (!id) return;
      setStoreId(id);
      setStoreName(body.data?.store?.name ?? "Store");
      const sessionTerminal = typeof window !== "undefined" ? window.sessionStorage.getItem("selfx-pos-terminal") : null;
      const resolvedTerminalId = body.data?.current_terminal?.id || sessionTerminal || "";
      if (resolvedTerminalId) setActiveTerminalId(resolvedTerminalId);
      if (body.data?.logo_url) setStoreLogoUrl(body.data.logo_url);
      if (body.data?.logo_dark_url) setStoreDarkLogoUrl(body.data.logo_dark_url);
      if (typeof body.data?.logo_width_px === "number") setLogoWidthPx(body.data.logo_width_px);
      if (typeof body.data?.show_store_name_with_logo === "boolean") setShowStoreNameWithLogo(body.data.show_store_name_with_logo);

      if (body.data?.stores && body.data.stores.length > 0) {
        const retailOnly = (body.data.stores as Array<{ id: string; name: string; code: string; location_role?: string }>).filter(
          (s) => s.location_role !== "warehouse",
        );
        setStores(retailOnly.length > 0 ? retailOnly : body.data.stores);
      } else {
        void fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } })
          .then((r) => r.json())
          .then((stBody) => {
            if (stBody.data?.stores) {
              const retailOnly = (stBody.data.stores as Array<{ id: string; name: string; code: string; location_role?: string }>).filter(
                (s) => s.location_role !== "warehouse",
              );
              setStores(retailOnly.length > 0 ? retailOnly : stBody.data.stores);
            }
          })
          .catch(() => {});
      }

      const [parked, current, items, keys, receiptRes, recRulesRes] = await Promise.all([
        fetch(`/api/v1/stores/${id}/holds`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/stores/${id}/shifts/current`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/stores/${id}/items`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/stores/${id}/quick-keys`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/stores/${id}/receipt`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/stores/${id}/recommendation-rules`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);

      if (recRulesRes?.ok) {
        const rb = await recRulesRes.json().catch(() => null);
        const rawData = rb?.data;
        if (Array.isArray(rawData)) {
          setPosRecommendationRules(rawData as PosRecommendationRule[]);
        } else if (rawData && Array.isArray(rawData.rules)) {
          setPosRecommendationRules(rawData.rules as PosRecommendationRule[]);
        }
      }

      if (parked.ok) {
        setHolds(((await parked.json()) as { data: { id: string; label: string | null; lines: { store_item_id: string; qty: number }[] }[] }).data);
      }
      if (current.ok) {
        const shift = (await current.json()) as { data: ShiftSummary | null };
        setShiftSummary(shift.data);
        setShiftOpen(shift.data?.status === "open");
      }
      if (receiptRes.ok) {
        const rData = ((await receiptRes.json()) as {
          data?: {
            receipt_footer?: string;
            pos_settings?: (Partial<PosSettings> & {
              requireOpenShift?: boolean;
              receiptPrintMode?: "browser_direct" | "preview" | "silent_thermal";
            }) | null;
            printer_settings?: {
              activeTemplateTab?: string;
              default_paper_width_mm?: number | string;
              auto_print_return?: boolean;
              auto_print_shift_z?: boolean;
              auto_print_void?: boolean;
              channels?: {
                pos?: {
                  paper_width?: string | number;
                  auto_print_return?: boolean;
                  auto_print_shift_z?: boolean;
                  auto_print_void?: boolean;
                };
                online?: {
                  paper_width?: string | number;
                };
                kiosk?: {
                  paper_width?: string | number;
                };
                packing_slip?: {
                  paper_width?: string | number;
                };
              };
            } | null;
            tax_enabled?: boolean;
            tax_scope?: string;
            global_tax_rates?: Array<{ name?: string; rate_bps?: number; rate_percent?: number; mode?: string }>;
            tax_config?: {
              tax_enabled?: boolean;
              tax_scope?: string;
              global_tax_rates?: Array<{ name?: string; rate_bps?: number; rate_percent?: number; mode?: string }>;
              gst_pricing_mode?: string;
              round_to_rupee?: boolean;
              is_composition_dealer?: boolean;
              default_gst_bps?: number;
              state_code?: string | null;
              gstin?: string | null;
            } | null;
            tenant_settings?: {
              requirePinForVoid?: boolean;
              requirePinForDiscount?: boolean;
              maxCashierDiscountPercent?: string | number;
              autoLockMinutes?: string | number;
              taxCalculationMethod?: string;
              gstPricingMode?: string;
              roundToRupee?: boolean;
              isCompositionDealer?: boolean;
              defaultGstPercent?: string | number;
              defaultGstBps?: string | number;
              stateCode?: string;
              gstin?: string;
              taxEnabled?: boolean;
              taxScope?: string;
              globalTaxRates?: Array<{ name?: string; rate_bps?: number; rate_percent?: number; mode?: string }>;
            } | null;
            popular_items_settings?: { show_in_pos?: boolean } | null;
            upi_vpa?: string;
            payee_name?: string;
            active_payment_gateways?: string[];
          };
        }).data;
        if (rData?.receipt_footer != null) setReceiptFooter(rData.receipt_footer);
        if (
          rData?.tenant_settings ||
          rData?.tax_config ||
          rData?.tax_enabled !== undefined ||
          rData?.tax_scope !== undefined
        ) {
          const ts = rData.tenant_settings ?? {};
          const tc = rData.tax_config;
          const rawMethod = String(
            tc?.gst_pricing_mode ?? ts.taxCalculationMethod ?? ts.gstPricingMode ?? "",
          ).toLowerCase();
          const gstPricingMode: "inclusive" | "exclusive" =
            rawMethod === "exclusive" ? "exclusive" : "inclusive";
          const defaultGstBps =
            tc?.default_gst_bps != null && Number.isFinite(Number(tc.default_gst_bps))
              ? Math.max(0, Math.round(Number(tc.default_gst_bps)))
              : ts.defaultGstBps != null && Number.isFinite(Number(ts.defaultGstBps))
                ? Math.max(0, Math.round(Number(ts.defaultGstBps)))
                : Math.max(0, Math.round((Number(ts.defaultGstPercent ?? 0) || 0) * 100));
          const gstinTrim = String(tc?.gstin ?? ts.gstin ?? "").trim().toUpperCase();
          const stateFromGstin = /^\d{2}/.test(gstinTrim) ? gstinTrim.slice(0, 2) : "";
          const taxEnabled =
            typeof rData.tax_enabled === "boolean"
              ? rData.tax_enabled
              : typeof tc?.tax_enabled === "boolean"
                ? tc.tax_enabled
                : typeof ts.taxEnabled === "boolean"
                  ? ts.taxEnabled
                  : true;
          const rawTaxScope = String(
            rData.tax_scope ?? tc?.tax_scope ?? ts.taxScope ?? "per_product",
          ).toLowerCase();
          const taxScope: "global" | "per_product" =
            rawTaxScope === "global" ? "global" : "per_product";
          const globalTaxRates = normalizeOfflineGlobalTaxRates(
            rData.global_tax_rates ?? tc?.global_tax_rates ?? ts.globalTaxRates ?? [],
          );
          const nextTaxCfg: OfflineTaxConfig = {
            taxEnabled,
            taxScope,
            globalTaxRates,
            gstPricingMode,
            roundToRupee: Boolean(tc?.round_to_rupee ?? ts.roundToRupee),
            isCompositionDealer: Boolean(tc?.is_composition_dealer ?? ts.isCompositionDealer),
            defaultGstBps,
            storeStateCode: String(tc?.state_code ?? ts.stateCode ?? "").trim() || stateFromGstin,
          };
          setOfflineTaxConfig(nextTaxCfg);
          try {
            window.localStorage.setItem(POS_TAX_CONFIG_KEY, JSON.stringify(nextTaxCfg));
          } catch {
            // Ignore quota errors
          }
        }
        if (rData?.printer_settings) {
          const ps = rData.printer_settings;
          const defaultMm = normalizePaperWidthMm(ps.default_paper_width_mm ?? ps.activeTemplateTab ?? 80);
          const resolveChMm = (raw?: string | number): PaperWidthMm => {
            if (raw == null || String(raw).trim() === "" || String(raw).toLowerCase() === "default") {
              return defaultMm;
            }
            return normalizePaperWidthMm(raw);
          };
          const posPaperMm = resolveChMm(ps.channels?.pos?.paper_width);
          const packingSlipPaperMm = resolveChMm(ps.channels?.packing_slip?.paper_width);
          const onlinePaperMm = resolveChMm(ps.channels?.online?.paper_width);
          setPrinterLifecycle({
            autoPrintReturn: ps.channels?.pos?.auto_print_return ?? ps.auto_print_return ?? true,
            autoPrintShiftZ: ps.channels?.pos?.auto_print_shift_z ?? ps.auto_print_shift_z ?? true,
            autoPrintVoid: ps.channels?.pos?.auto_print_void ?? ps.auto_print_void ?? false,
            paperWidth: posPaperMm <= 58 ? "58mm" : "80mm",
            posPaperMm,
            packingSlipPaperMm,
            onlinePaperMm,
          });
        }
        if (rData?.popular_items_settings) {
          setShowPopularInPos(rData.popular_items_settings.show_in_pos !== false);
        }
        if (rData?.upi_vpa) setStoreUpiVpa(rData.upi_vpa);
        if (rData?.payee_name) setStorePayeeName(rData.payee_name);
        if (rData?.active_payment_gateways) setActiveGateways(rData.active_payment_gateways);
        if (rData?.pos_settings || rData?.tenant_settings) {
          setPosPolicy({
            requireOpenShift: rData?.pos_settings?.requireOpenShift !== false,
            receiptPrintMode: rData?.pos_settings?.receiptPrintMode ?? "silent_thermal",
            requirePinForVoid: Boolean(rData?.tenant_settings?.requirePinForVoid ?? true),
            requirePinForDiscount: Boolean(rData?.tenant_settings?.requirePinForDiscount ?? false),
            maxCashierDiscountPercent: Number(rData?.tenant_settings?.maxCashierDiscountPercent ?? 15) || 15,
            autoLockMinutes: Number(rData?.tenant_settings?.autoLockMinutes ?? 0) || 0,
          });
        }
        if (rData?.pos_settings) {
          const mergedScale = normalizeWeighingScaleConfig(rData.pos_settings.weighingScale ?? loadWeighingScaleConfig());
          const merged = {
            ...loadPosSettings(),
            ...rData.pos_settings,
            allowOversell: false,
            weighingScale: mergedScale,
          };
          setSettings(merged);
          setScaleConfig(mergedScale);
          saveWeighingScaleConfig(mergedScale);
          localStorage.setItem(POS_SETTINGS_KEY, JSON.stringify(merged));
        }
      }
      if (items.ok) {
        const payload = (await items.json()) as {
          data: {
            id: string;
            name: string;
            sku: string;
            selling_price_paise: number;
            mrp_paise?: number | null;
            cost_paise?: number | null;
            category?: string | null;
            category_id?: string | null;
            brand?: string | null;
            on_hand?: string | number;
            reserved?: string | number;
            available?: string | number | null;
            image?: string | null;
            track_stock?: boolean;
            is_available?: boolean;
            in_stock?: boolean;
            is_popular?: boolean;
            variant_group_id?: string | null;
            variant_label?: string | null;
            variant_parent_name?: string | null;
            gst_bps?: number | null;
            effective_gst_bps?: number | null;
            cess_bps?: number | null;
            effective_cess_bps?: number | null;
            hsn_code?: string | null;
            batches?: ItemBatch[] | null;
            details?: { sold_by?: string; plu?: string; predefined_barcode?: string; min_weight_kg?: number; max_weight_kg?: number; is_popular?: boolean; featured?: boolean; wholesale_paise?: number | null; min_price_paise?: number | null } | null;
          }[];
        };
        if (payload.data.length === 0) {
          setCatalog([]);
        } else {
          const nextTaxMeta: Record<string, ItemTaxMeta> = {};
          for (const rawItem of payload.data) {
            const resolvedGst =
              rawItem.effective_gst_bps != null && Number.isFinite(Number(rawItem.effective_gst_bps))
                ? Math.max(0, Math.round(Number(rawItem.effective_gst_bps)))
                : rawItem.gst_bps != null && Number.isFinite(Number(rawItem.gst_bps))
                  ? Math.max(0, Math.round(Number(rawItem.gst_bps)))
                  : null;
            const resolvedCess =
              rawItem.effective_cess_bps != null && Number.isFinite(Number(rawItem.effective_cess_bps))
                ? Math.max(0, Math.round(Number(rawItem.effective_cess_bps)))
                : rawItem.cess_bps != null && Number.isFinite(Number(rawItem.cess_bps))
                  ? Math.max(0, Math.round(Number(rawItem.cess_bps)))
                  : 0;
            nextTaxMeta[rawItem.id] = {
              gst_bps: resolvedGst,
              cess_bps: resolvedCess,
              hsn: rawItem.hsn_code ?? null,
            };
          }
          setItemTaxMeta(nextTaxMeta);
          try {
            window.localStorage.setItem(POS_ITEM_TAX_META_KEY, JSON.stringify(nextTaxMeta));
          } catch {
            // Ignore quota errors
          }
          const mapped = payload.data.map((item) => {
            const onHandNum = Number(item.on_hand ?? 0);
            const reservedNum = Number(item.reserved ?? 0);
            const effectiveAvailable =
              item.available != null
                ? Number(item.available)
                : Math.max(0, onHandNum - reservedNum);
            const trackStock = item.track_stock !== false;
            const isOos =
              item.is_available === false ||
              item.in_stock === false ||
              (trackStock && effectiveAvailable <= 0.0001);
            const activeBatches: ItemBatch[] = Array.isArray(item.batches)
              ? item.batches
                  .filter((b) => (b.status ?? "active") === "active" && Number(b.qty_remaining ?? 0) > 0)
                  .map((b) => ({
                    id: b.id,
                    batch_number: b.batch_number,
                    manufacturing_date: b.manufacturing_date ?? null,
                    expiry_date: b.expiry_date ?? null,
                    qty_remaining: Number(b.qty_remaining ?? 0),
                    cost_paise: b.cost_paise,
                    markdown_price_paise: b.markdown_price_paise ?? null,
                    markdown_pct: b.markdown_pct ?? null,
                    status: b.status ?? "active",
                  }))
              : [];
            return {
              id: item.id,
              name: item.name,
              sku: item.sku,
              paise: item.selling_price_paise,
              category: item.category,
              categoryId: item.category_id,
              brand: item.brand,
              image: item.image,
              onHand: onHandNum,
              reserved: reservedNum,
              available: effectiveAvailable,
              trackStock,
              isAvailable: !isOos,
              isPopular: Boolean(item.is_popular || item.details?.is_popular || item.details?.featured),
              batchNumber: activeBatches[0]?.batch_number ?? null,
              expiresOn: activeBatches[0]?.expiry_date ?? null,
              batches: activeBatches,
              variant_group_id: item.variant_group_id ?? null,
              variant_label: item.variant_label ?? null,
              variant_parent_name: item.variant_parent_name ?? null,
              soldBy: (item.details?.sold_by === "weight" ? "weight" : "unit") as "unit" | "weight",
              plu: item.details?.plu || "",
              barcode: item.details?.predefined_barcode || "",
              minWeightKg: Number(item.details?.min_weight_kg ?? 0),
              maxWeightKg: Number(item.details?.max_weight_kg ?? 0),
              mrpPaise: item.mrp_paise ?? null,
              costPaise: item.cost_paise ?? null,
              wholesalePaise: item.details?.wholesale_paise ?? null,
              minPricePaise: item.details?.min_price_paise ?? null,
            };
          });
          setCatalog(mapped);
          void cacheCatalogLocally(mapped);
          setCategories([...new Set(payload.data.map((item) => item.category).filter((name): name is string => Boolean(name)))]);
          setBrands([...new Set(payload.data.map((item) => item.brand).filter((name): name is string => Boolean(name)))]);
        }
      } else {
        const cached = await loadCachedCatalog();
        if (cached.length > 0) {
          setCatalog(cached);
          showNotice(`Offline mode: loaded ${cached.length} items from local cache`, "ok");
        }
      }
      if (keys.ok) {
        setQuickIds(((await keys.json()) as { data: { store_item_id: string }[] }).data.map((row) => row.store_item_id));
      }
      void loadPosOrders();
    })();

    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw-pos.js", { scope: "/pos" }).catch(() => {});
    }

    function handleOnline() {
      setIsOnline(true);
      showNotice("Network connection restored. Syncing offline bills...", "ok");
      void sendParked();
    }
    function handleOffline() {
      setIsOnline(false);
      showNotice("Offline mode active. Sales will queue safely in local outbox.", "error");
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    void refreshOfflineSyncStatus();

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  async function refreshOfflineSyncStatus() {
    try {
      const parked = await readOutbox();
      setPendingSyncCount(parked.length);
    } catch {
      // ignore IndexedDB errors
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    try {
      const res = await fetch("/api/v1/pos/offline-sales?status=rejected", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          data?: { summary?: { rejected?: number } };
        } | null;
        if (typeof body?.data?.summary?.rejected === "number") {
          setRejectedSyncCount(body.data.summary.rejected);
        }
      }
    } catch {
      // ignore transient network errors
    }
  }

  async function loadPosOrders(options?: { quiet?: boolean }) {
    const quiet = options?.quiet === true;
    try {
      if (!quiet) setPosOrdersLoading(true);
      const url = storeId ? `/api/v1/orders?store_id=${encodeURIComponent(storeId)}&context=pos` : "/api/v1/orders?context=pos";
      const res = await fetch(url, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = await res.json();
        setPosOrders(Array.isArray(body?.data) ? body.data : []);
      }
      if (storeId) {
        const holdsRes = await fetch(`/api/v1/stores/${storeId}/holds`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (holdsRes.ok) {
          const holdsBody = await holdsRes.json();
          if (Array.isArray(holdsBody?.data)) setHolds(holdsBody.data);
        }
      }
    } catch {
      // ignore
    } finally {
      if (!quiet) setPosOrdersLoading(false);
    }
  }

  const seenPosOrderIdsRef = useRef<Set<string>>(new Set());
  const posPollReadyRef = useRef(false);

  useSmartPoll(
    async (signal) => {
      const url = storeId ? `/api/v1/orders?store_id=${encodeURIComponent(storeId)}&context=pos` : "/api/v1/orders?context=pos";
      const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" }, signal });
      if (!response.ok) return;
      const rows = ((await response.json()) as { data?: any[] }).data ?? [];
      setPosOrders(rows);
      const fresh = rows.filter((row) => {
        if (row.channel === "counter") return row.status !== "voided" && row.status !== "cancelled";
        return row.payment_status === "captured" || ["placed", "accepted", "packing", "ready", "ready_for_pickup", "out_for_delivery", "completed"].includes(String(row.status));
      });
      const seen = seenPosOrderIdsRef.current;
      if (!posPollReadyRef.current) {
        fresh.forEach((row) => claimOrderAnnouncement(`paid:${row.id}`));
      } else {
        for (const row of fresh) {
          if (seen.has(row.id)) continue;
          if (!claimOrderAnnouncement(`paid:${row.id}`)) continue;
          showToast(`Order ${row.number ?? "new"} placed.`, "ok", 3000);
        }
      }
      seen.clear();
      fresh.forEach((row) => seen.add(row.id));
      posPollReadyRef.current = true;
    },
    10_000,
    { immediate: true },
  );

  async function transitionPosOrder(orderId: string, toStatus: string) {
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/transitions`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({ to: toStatus }),
      });
      if (res.ok) {
        showNotice(`Order marked as ${toStatus}.`, "ok");
        await loadPosOrders({ quiet: true });
      } else {
        const data = await res.json();
        showNotice(data?.error?.message ?? "Status transition failed.", "error");
      }
    } catch {
      showNotice("Failed to update order status.", "error");
    }
  }

  async function discardHold(holdId: string) {
    if (!storeId) return;
    await fetch(`/api/v1/stores/${storeId}/holds/${holdId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
    });
    setHolds((current) => current.filter((row) => row.id !== holdId));
    showNotice("Draft ticket discarded.", "ok");
  }

  async function confirmCancelPosOrder(payload: { reason: string | null; comments: string | null; refund: boolean }) {
    if (!cancelTarget) return;
    setCancelBusy(true);
    try {
      const res = await fetch(`/api/v1/orders/${cancelTarget.id}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        showNotice(
          payload.refund ? "Order cancelled & marked refunded." : "Order cancelled.",
          "ok",
        );
        setCancelTarget(null);
        await loadPosOrders({ quiet: true });
      } else {
        const data = await res.json().catch(() => null);
        showNotice(data?.error?.message ?? "Failed to cancel order.", "error");
      }
    } catch {
      showNotice("Failed to cancel order.", "error");
    } finally {
      setCancelBusy(false);
    }
  }

  const regularPosOrders = useMemo(
    () => posOrders.filter((o) => !["cancelled", "rejected", "voided"].includes(String(o.status || ""))),
    [posOrders],
  );

  const cancelledPosOrders = useMemo(
    () => posOrders.filter((o) => ["cancelled", "rejected", "voided"].includes(String(o.status || ""))),
    [posOrders],
  );

  const activePosOrdersCount = useMemo(() => {
    const openOrders = regularPosOrders.filter((o) => {
      if (["delivered", "picked_up"].includes(String(o.status || ""))) return false;
      if (o.channel === "counter" && String(o.packing_status || "") === "completed") return false;
      return true;
    }).length;
    return openOrders + holds.length;
  }, [regularPosOrders, holds.length]);

  const filteredPosOrders = useMemo(
    () => (posOrdersTab === "cancelled" ? cancelledPosOrders : regularPosOrders),
    [posOrdersTab, regularPosOrders, cancelledPosOrders],
  );

  function printPackingSlip(order: any) {
    printPackingSlipWindow(order, printerLifecycle);
  }

  function printOrderReceipt(order: any) {
    printOrderReceiptWindow(order, {
      printerLifecycle,
      receiptFooter,
      brandAppName: brandConfig.app_name,
    });
  }

  const [weightItem, setWeightItem] = useState<Item | null>(null);
  const [weightInput, setWeightInput] = useState("0");
  const [weightUnit, setWeightUnit] = useState<"kg" | "g">("kg");

  function parseScaleBarcode(raw: string): { sku: string; qty: number; isScale: boolean; pricePaise?: number } {
    return parseScaleBarcodeWithConfig(raw, scaleConfig);
  }

  async function kickCashDrawer() {
    try {
      const kickBytes = [0x1B, 0x70, 0x00, 0x19, 0xFA]; // ESC p 0 25 250
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const channel = new BroadcastChannel("selfx_hardware_bridge");
        channel.postMessage({ type: "CASH_DRAWER_KICK", bytes: kickBytes });
        channel.close();
      }
      if (storeId) {
        const csrfMatch = typeof document !== "undefined"
          ? document.cookie.split("; ").find((r) => r.startsWith("XSRF-TOKEN="))
          : null;
        const csrfToken = csrfMatch ? decodeURIComponent(csrfMatch.split("=")[1] || "") : "";
        const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/cash-drawer/kick`, {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrfToken,
          },
          body: JSON.stringify(activeTerminalId ? { terminal_id: activeTerminalId } : {}),
        });
        if (!res.ok) {
          showNotice("Cash drawer kick job could not be queued — verify printer connection.", "error");
          return;
        }
      }
      showNotice("Cash drawer kick job dispatched to receipt printer (ESC/POS pin 2)", "ok");
    } catch {
      showNotice("Failed to dispatch cash drawer kick.", "error");
    }
  }

  // Live Weighing Scale state & WebSerial driver
  const [liveWeightKg, setLiveWeightKg] = useState<number>(0);
  const [isScaleConnected, setIsScaleConnected] = useState(false);
  const [scaleModalOpen, setScaleModalOpen] = useState(false);
  const [scaleStatusText, setScaleStatusText] = useState("Scale not connected");

  const serialPortRef = useRef<any>(null);
  const serialReaderRef = useRef<any>(null);
  const serialWriterRef = useRef<any>(null);
  const serialPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stableCountRef = useRef(0);
  const lastStableKgRef = useRef(0);
  const autoPrintedThisPlacementRef = useRef(false);
  const selectedScaleItemRef = useRef<Item | null>(null);
  const scaleConfigRef = useRef<WeighingScaleConfig>(scaleConfig);

  useEffect(() => {
    scaleConfigRef.current = scaleConfig;
  }, [scaleConfig]);

  useEffect(() => {
    selectedScaleItemRef.current = catalog.find((it) => it.id === selectedScaleItemId && it.soldBy === "weight") ?? null;
  }, [catalog, selectedScaleItemId]);

  useEffect(() => {
    if (scaleModalOpen && !selectedScaleItemId) {
      const firstWeighed = catalog.find((it) => it.soldBy === "weight");
      if (firstWeighed) setSelectedScaleItemId(firstWeighed.id);
    }
  }, [scaleModalOpen, selectedScaleItemId, catalog]);

  function updateSerialConfig(patch: Partial<ScaleSerialConfig>) {
    setSerialConfig((prev) => {
      const next = { ...prev, ...patch };
      saveScaleSerialConfig(next);
      return next;
    });
  }

  async function disconnectScale() {
    if (serialPollTimerRef.current) {
      clearInterval(serialPollTimerRef.current);
      serialPollTimerRef.current = null;
    }
    try {
      await serialReaderRef.current?.cancel();
    } catch {
      // ignore
    }
    try {
      serialWriterRef.current?.releaseLock?.();
    } catch {
      // ignore
    }
    try {
      await serialPortRef.current?.close();
    } catch {
      // ignore
    }
    serialReaderRef.current = null;
    serialWriterRef.current = null;
    serialPortRef.current = null;
    setIsScaleConnected(false);
    setLiveWeightKg(0);
    setScaleStatusText("Scale not connected");
  }

  async function connectScale() {
    if (typeof window === "undefined") return;
    if (isScaleConnected) {
      await disconnectScale();
      showNotice("Weighing scale disconnected", "ok");
      return;
    }
    if (!("serial" in navigator)) {
      setScaleStatusText("Web Serial not supported in this browser (use Chrome / Edge)");
      showNotice("Web Serial API requires Chrome, Edge, or Brave", "error");
      return;
    }
    try {
      setScaleStatusText("Requesting serial port...");
      const port = await (navigator as any).serial.requestPort();
      await port.open({
        baudRate: serialConfig.baudRate || 9600,
        dataBits: serialConfig.dataBits || 8,
        stopBits: 1,
        parity: serialConfig.parity || "none",
      });
      serialPortRef.current = port;
      stableCountRef.current = 0;
      lastStableKgRef.current = 0;
      autoPrintedThisPlacementRef.current = false;
      setIsScaleConnected(true);
      setScaleStatusText(`Scale connected (${serialConfig.baudRate} baud)`);
      showNotice("Weighing scale connected via COM / USB Serial", "ok");

      if (serialConfig.weightRequestCommand.trim() && port.writable) {
        try {
          const writer = port.writable.getWriter();
          serialWriterRef.current = writer;
          const payload = new TextEncoder().encode(unescapeSerialCommand(serialConfig.weightRequestCommand));
          serialPollTimerRef.current = setInterval(() => {
            void writer.write(payload).catch(() => {});
          }, 420);
        } catch {
          // ignore write channel errors if scale streams automatically
        }
      }

      const textDecoder = new TextDecoderStream();
      void port.readable.pipeTo(textDecoder.writable).catch(() => {});
      const reader = textDecoder.readable.getReader();
      serialReaderRef.current = reader;

      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buffer += value;
          const lines = buffer.split(/[\r\n]+/);
          buffer = lines.pop() || "";
          for (const line of lines) {
            const parsed = parseWeightFromSerialLine(line, serialConfig.scaleUnit);
            if (parsed !== null) {
              setLiveWeightKg(parsed);
              if (parsed <= 0.005) {
                stableCountRef.current = 0;
                lastStableKgRef.current = 0;
                autoPrintedThisPlacementRef.current = false;
              } else if (Math.abs(parsed - lastStableKgRef.current) < 0.002) {
                stableCountRef.current += 1;
                if (
                  stableCountRef.current >= 3 &&
                  !autoPrintedThisPlacementRef.current &&
                  scaleConfigRef.current.autoPrintStable &&
                  selectedScaleItemRef.current
                ) {
                  autoPrintedThisPlacementRef.current = true;
                  printScaleLabel(selectedScaleItemRef.current, parsed);
                }
              } else {
                lastStableKgRef.current = parsed;
                stableCountRef.current = 1;
              }
            }
          }
        }
      }
    } catch (err: any) {
      console.warn("Serial scale error:", err);
      setScaleStatusText(`Scale error: ${err?.message || err}`);
      await disconnectScale();
    }
  }

  function simulateScaleWeight(weight: number) {
    setLiveWeightKg(weight);
    setIsScaleConnected(true);
    setScaleStatusText(`Simulated: ${weight.toFixed(3)} kg`);
    showNotice(`Weighing scale set to ${weight.toFixed(3)} kg`, "ok");
  }

  async function scan(code: string) {
    if (!storeId || code.trim().length < 2) return;
    const rawTrimmed = code.trim();
    if (/^KSK-/i.test(rawTrimmed)) {
      setQuery("");
      await validateKioskPickupQr(rawTrimmed);
      return;
    }
    const { sku: parsedCode, qty: parsedScaleQty, isScale, pricePaise } = parseScaleBarcode(rawTrimmed);

    const pCode = parsedCode.toLowerCase();
    const pCodeTrim = pCode.replace(/^0+/, "");
    const rawLower = rawTrimmed.toLowerCase();

    const localMatch = catalog.find((row) => {
      const rowSku = row.sku.toLowerCase();
      const rowSkuTrim = rowSku.replace(/^0+/, "");
      const rowPlu = (row.plu || "").replace(/^0+/, "");
      const rowBarcode = (row.barcode || "").toLowerCase();
      if (isScale && rowPlu && (rowPlu === pCodeTrim || row.plu === parsedCode)) return true;
      if (!isScale && rowBarcode && rowBarcode === rawLower) return true;
      return (
        rowSku === pCode ||
        rowSku === rawLower ||
        row.id.toLowerCase() === pCode ||
        (pCodeTrim !== "" && rowSkuTrim === pCodeTrim) ||
        rowSku.endsWith(pCode) ||
        rowSku.includes(pCode)
      );
    });

    const resolveScaleQty = (itemRatePaise: number): number => {
      if (pricePaise != null && pricePaise > 0 && itemRatePaise > 0) {
        return Math.max(0.001, Number((pricePaise / itemRatePaise).toFixed(3)));
      }
      return parsedScaleQty;
    };

    if (localMatch) {
      if (isScale) {
        const finalQty = resolveScaleQty(localMatch.paise);
        setLines((current) => ({
          ...current,
          [localMatch.id]: Number(((current[localMatch.id] ?? 0) + finalQty).toFixed(3)),
        }));
        showNotice(
          `Scanned weighed item: ${localMatch.name} (${finalQty.toFixed(3)} kg = ₹${((localMatch.paise * finalQty) / 100).toFixed(2)})`,
          "ok",
        );
      } else {
        add(localMatch.id, 1);
      }
      setQuery("");
      return;
    }

    const response = await fetch(`/api/v1/stores/${storeId}/pos/lookup?code=${encodeURIComponent(parsedCode)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return;
    const body = (await response.json()) as {
      data: {
        id: string;
        name: string;
        sku: string;
        selling_price_paise: number;
        details?: { sold_by?: string; plu?: string; predefined_barcode?: string } | null;
      };
    };
    const item: Item = {
      id: body.data.id,
      name: body.data.name,
      sku: body.data.sku,
      paise: body.data.selling_price_paise,
      soldBy: body.data.details?.sold_by === "weight" ? "weight" : "unit",
      plu: body.data.details?.plu || "",
      barcode: body.data.details?.predefined_barcode || "",
    };
    setCatalog((current) => (current.some((row) => row.id === item.id) ? current : [item, ...current]));
    if (isScale) {
      const finalQty = resolveScaleQty(item.paise);
      setLines((current) => ({
        ...current,
        [item.id]: Number(((current[item.id] ?? 0) + finalQty).toFixed(3)),
      }));
      showNotice(
        `Scanned weighed item: ${item.name} (${finalQty.toFixed(3)} kg = ₹${((item.paise * finalQty) / 100).toFixed(2)})`,
        "ok",
      );
    } else {
      add(item.id, 1);
    }
    setQuery("");
  }

  function printKioskHandoverReceipt(rec: KioskQrReceipt) {
    printKioskHandoverReceiptWindow(rec, {
      storeName,
      receiptFooter,
      paperWidth: printerLifecycle.paperWidth,
      brandAppName: brandConfig.app_name,
    });
  }

  async function validateKioskPickupQr(
    rawCode: string,
    opts: { reprint?: boolean; collectPayment?: boolean } = {},
  ) {
    const normalized = rawCode.trim();
    if (!normalized || !storeId) return;
    setKioskQrModalOpen(true);
    setKioskQrInput(normalized);
    setKioskQrBusy(true);
    try {
      const [res, agentUp] = await Promise.all([
        fetch("/api/v1/kiosk/validate-qr", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({
            qr_code: normalized,
            code: normalized,
            store_id: storeId,
            ...(opts.reprint ? { reprint: true } : {}),
            ...(opts.collectPayment ? { collect_payment: true } : {}),
          }),
        }),
        checkAgentStatus(),
      ]);

      const body = (await res.json().catch(() => ({}))) as {
        data?: {
          order?: { token_number?: number | string | null; display_token?: string | null; number?: string };
          receipt?: NonNullable<typeof kioskQrResult>["receipt"];
          message?: string;
        };
        error?: {
          code?: string;
          message?: string;
          details?: { validated_at?: string; validated_by?: string };
        };
      };

      if (res.ok && body.data?.receipt) {
        const rec = {
          ...body.data.receipt,
          token_number: body.data.receipt.token_number ?? body.data.order?.token_number ?? null,
          display_token: body.data.receipt.display_token ?? body.data.order?.display_token ?? null,
        };
        setKioskQrResult({
          status: "verified",
          qrCode: normalized,
          message: body.data.message || `Order ${rec.order_number} verified for handover.`,
          validatedAt: rec.validated_at,
          validatedBy: rec.validated_by,
          agentOnline: agentUp,
          receipt: rec,
        });
        if (settings.tapSound) playPosSound("chime", settings.soundVolume);
        if (rec.open_drawer) {
          kickCashDrawer();
        }
        if (rec.auto_print !== false && !agentUp) {
          printKioskHandoverReceipt(rec);
        }
        showToast(
          agentUp
            ? `Kiosk QR verified (${rec.order_number}). Counter handover slip queued to Print Agent.`
            : `Kiosk QR verified (${rec.order_number}).`,
          "ok",
        );
        void loadPosOrders({ quiet: true });
        return;
      }

      if (res.status === 409) {
        setKioskQrResult({
          status: "already_redeemed",
          qrCode: normalized,
          message: body.error?.message || "This Kiosk QR code was already redeemed at the counter.",
          validatedAt: body.error?.details?.validated_at,
          validatedBy: body.error?.details?.validated_by,
          agentOnline: agentUp,
        });
        showToast(body.error?.message || "Kiosk QR already redeemed.", "warning");
        return;
      }

      if (res.status === 402) {
        setKioskQrResult({
          status: "payment_required",
          qrCode: normalized,
          message: body.error?.message || "Payment is pending for this Kiosk order.",
          agentOnline: agentUp,
        });
        showToast(body.error?.message || "Payment pending for this Kiosk order.", "warning");
        return;
      }

      setKioskQrResult({
        status: "error",
        qrCode: normalized,
        message: body.error?.message || `QR code could not be validated (${res.status}).`,
        agentOnline: agentUp,
      });
      showToast(body.error?.message || "QR code not found.", "error");
    } catch {
      setKioskQrResult({
        status: "error",
        qrCode: normalized,
        message: "Network error while validating Kiosk QR code.",
      });
      showToast("Network error while validating Kiosk QR.", "error");
    } finally {
      setKioskQrBusy(false);
    }
  }

  function printHeldEstimate(hold: HeldDraft) {
    printHeldEstimateWindow(hold, {
      catalog,
      storeName,
      printerLifecycle,
      brandAppName: brandConfig.app_name,
      onPopupBlocked: () => showToast("Allow browser popups to print estimate slips.", "warning"),
    });
  }

  function printCreditNoteSlip(cn: LastCreditNote) {
    printCreditNoteSlipWindow(cn, {
      storeName,
      printerLifecycle,
      brandAppName: brandConfig.app_name,
    });
  }

  function printVoidSlip(v: LastVoidSlip) {
    printVoidSlipWindow(v, {
      storeName,
      printerLifecycle,
      brandAppName: brandConfig.app_name,
    });
  }

  function csrf(): string {
    return decodeURIComponent(document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "");
  }

  usePrintJobPoller({
    storeId,
    enabled: Boolean(storeId),
    intervalMs: 3000,
    csrfToken: typeof document !== "undefined" ? csrf() : "",
    onJobStarted: (job) => {
      setPrintStatus({
        type: "queued",
        message: `Printing receipt #${job.id.slice(0, 8)}...`,
      });
    },
    onJobProcessed: (job, transport) => {
      setPrintStatus({
        type: "success",
        message: `Receipt printed successfully (#${job.id.slice(0, 8)}) via ${
          transport === "agent" ? "Print Agent" : transport === "browser_raw" ? "WebUSB" : "Print Dialog"
        }`,
      });
      showToast(
        `Receipt #${job.id.slice(0, 8)} printed via ${
          transport === "agent" ? "Print Agent" : transport === "browser_raw" ? "WebUSB" : "Print Dialog"
        }`,
        "ok",
      );
      setTimeout(() => {
        setPrintStatus(null);
      }, 6000);
    },
    onFallbackPrompt: (job, reason) => {
      setPrintFallbackPrompt(reason);
      if (job.sale_id) {
        setPrintFallbackSaleId(job.sale_id);
      }
    },
  });

  async function openShiftModal() {
    if (storeId) {
      setShiftLoading(true);
      try {
        const res = await fetch(`/api/v1/stores/${storeId}/shifts/current`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (res.ok) {
          const body = (await res.json()) as { data: ShiftSummary | null };
          setShiftSummary(body.data);
          setShiftOpen(body.data?.status === "open");
        }
      } catch (err) {
        console.warn("Failed to fetch current shift summary:", err);
      } finally {
        setShiftLoading(false);
      }
    }
    setPanel("shift");
  }

  function printShiftReport(zClose?: {
    closingCashPaise?: number;
    expectedCashPaise?: number;
    differencePaise?: number;
    isZReport?: boolean;
  }) {
    printShiftReportWindow({
      shiftSummary,
      storeName,
      paperWidth: printerLifecycle.paperWidth,
      brandAppName: brandConfig.app_name,
      zClose,
    });
  }

  function printScaleLabel(item: Item, weightKg: number) {
    printScaleLabelWindow(item, weightKg, {
      scaleConfig,
      storeName,
      brandAppName: brandConfig.app_name,
    });
  }

  function handleItemClick(item: Item & { allVariants?: Item[] }) {
    if (item.variant_group_id) {
      const siblingVariants = item.allVariants || catalog.filter((row) => row.variant_group_id === item.variant_group_id);
      if (siblingVariants.length > 1) {
        if (siblingVariants.every(isItemOutOfStock)) {
          showNotice(`"${item.name}" is Out of Stock.`, "error");
          return;
        }
        const firstInStock = siblingVariants.find((v) => !isItemOutOfStock(v)) || siblingVariants[0];
        setVariantModalGroup({
          parentName: item.variant_parent_name || item.name,
          image: item.image,
          category: item.category,
          variants: siblingVariants,
        });
        setSelectedVariantId(firstInStock?.id || "");
        setVariantQty(1);
        return;
      }
    }
    if (isItemOutOfStock(item)) {
      showNotice(`"${item.name}" is Out of Stock.`, "error");
      return;
    }
    if (item.soldBy === "weight") {
      setWeightItem(item);
      setWeightInput("0");
      setWeightUnit("kg");
      return;
    }
    add(item.id);
  }

  function commitWeight() {
    if (!weightItem) return;
    const raw = Number(weightInput);
    if (!Number.isFinite(raw) || raw <= 0) return;
    const kg = weightUnit === "g" ? raw / 1000 : raw;
    const min = weightItem.minWeightKg || 0;
    const max = weightItem.maxWeightKg || 0;
    if (min > 0 && kg < min) {
      showNotice(`Minimum weight is ${min} kg`, "error");
      return;
    }
    if (max > 0 && kg > max) {
      showNotice(`Maximum weight is ${max} kg`, "error");
      return;
    }
    if (weightItem.trackStock !== false) {
      const available = getEffectiveAvailable(weightItem);
      if (available <= 0.0001 || kg > available + 0.0001) {
        showNotice(`Only ${available} kg available for "${weightItem.name}".`, "error");
        return;
      }
    }
    setLines((current) => ({ ...current, [weightItem.id]: Number(kg.toFixed(3)) }));
    setWeightItem(null);
  }

  async function openShift() {
    if (!storeId) return;
    const response = await fetch(`/api/v1/stores/${storeId}/shifts/open`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({ opening_cash_paise: Math.round(Number(openingRupees || 0) * 100) }),
    });
    if (response.ok) {
      setShiftOpen(true);
      void openShiftModal();
      showNotice("Shift is now open.", "ok");
    }
  }

  async function moveCash(direction: "in" | "out") {
    if (!storeId) return;
    const response = await fetch(`/api/v1/stores/${storeId}/shifts/cash`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        direction,
        amount_paise: Math.round(Number(cashRupees) * 100),
        reason: cashReason,
      }),
    });
    const body = (await response.json()) as { data?: { expected_paise: number }; error?: { message: string } };
    showNotice(
      response.ok ? `Drawer ${formatInr(body.data?.expected_paise ?? 0)}` : (body.error?.message ?? "The cash movement was not saved."),
      response.ok ? "ok" : "error",
    );
  }

  const [posPolicy, setPosPolicy] = useState<{
    requireOpenShift: boolean;
    receiptPrintMode: "browser_direct" | "preview" | "silent_thermal";
    requirePinForVoid: boolean;
    requirePinForDiscount: boolean;
    maxCashierDiscountPercent: number;
    autoLockMinutes: number;
  }>({
    requireOpenShift: true,
    receiptPrintMode: "silent_thermal",
    requirePinForVoid: true,
    requirePinForDiscount: false,
    maxCashierDiscountPercent: 15,
    autoLockMinutes: 0,
  });
  const lastPolicyRefreshRef = useRef<number>(0);

  // Live-refresh receiptPrintMode & POS policy on storage updates (other tab Settings save)
  // and on window focus / tab visibility change so changes take effect without a full reload.
  useEffect(() => {
    if (typeof window === "undefined") return;

    const isValidPrintMode = (
      mode: unknown,
    ): mode is "browser_direct" | "preview" | "silent_thermal" =>
      mode === "browser_direct" || mode === "preview" || mode === "silent_thermal";

    const syncFromStorage = () => {
      try {
        const raw = window.localStorage.getItem(POS_SETTINGS_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          receiptPrintMode?: unknown;
          requireOpenShift?: unknown;
        };
        if (isValidPrintMode(parsed.receiptPrintMode) || typeof parsed.requireOpenShift === "boolean") {
          setPosPolicy((prev) => ({
            ...prev,
            ...(isValidPrintMode(parsed.receiptPrintMode) ? { receiptPrintMode: parsed.receiptPrintMode } : {}),
            ...(typeof parsed.requireOpenShift === "boolean" ? { requireOpenShift: parsed.requireOpenShift } : {}),
          }));
        }
      } catch {
        // ignore malformed localStorage
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === POS_SETTINGS_KEY) {
        syncFromStorage();
      }
    };

    const refreshFromServer = () => {
      syncFromStorage();
      if (!storeId) return;
      const nowMs = Date.now();
      if (nowMs - lastPolicyRefreshRef.current < 2000) return;
      lastPolicyRefreshRef.current = nowMs;
      void fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/receipt`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
        .then(async (res) => {
          if (!res.ok) return;
          const body = (await res.json().catch(() => null)) as {
            data?: {
              receipt_footer?: string;
              pos_settings?: {
                requireOpenShift?: boolean;
                receiptPrintMode?: "browser_direct" | "preview" | "silent_thermal";
              } | null;
              tenant_settings?: {
                requirePinForVoid?: boolean;
                requirePinForDiscount?: boolean;
                maxCashierDiscountPercent?: string | number;
                autoLockMinutes?: string | number;
              } | null;
            };
          } | null;
          const rData = body?.data;
          if (!rData) return;
          if (rData.receipt_footer != null) setReceiptFooter(rData.receipt_footer);
          if (rData.pos_settings || rData.tenant_settings) {
            setPosPolicy((prev) => ({
              requireOpenShift: rData.pos_settings?.requireOpenShift !== undefined
                ? rData.pos_settings.requireOpenShift !== false
                : prev.requireOpenShift,
              receiptPrintMode: isValidPrintMode(rData.pos_settings?.receiptPrintMode)
                ? rData.pos_settings!.receiptPrintMode!
                : prev.receiptPrintMode,
              requirePinForVoid: rData.tenant_settings?.requirePinForVoid !== undefined
                ? Boolean(rData.tenant_settings.requirePinForVoid)
                : prev.requirePinForVoid,
              requirePinForDiscount: rData.tenant_settings?.requirePinForDiscount !== undefined
                ? Boolean(rData.tenant_settings.requirePinForDiscount)
                : prev.requirePinForDiscount,
              maxCashierDiscountPercent: rData.tenant_settings?.maxCashierDiscountPercent !== undefined
                ? (Number(rData.tenant_settings.maxCashierDiscountPercent) || 15)
                : prev.maxCashierDiscountPercent,
              autoLockMinutes: rData.tenant_settings?.autoLockMinutes !== undefined
                ? (Number(rData.tenant_settings.autoLockMinutes) || 0)
                : prev.autoLockMinutes,
            }));
          }
        })
        .catch(() => {
          // ignore transient offline errors on focus refresh
        });
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshFromServer();
      }
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refreshFromServer);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refreshFromServer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [storeId]);
  const [posLocked, setPosLocked] = useState(false);
  const [pinModal, setPinModal] = useState<{
    open: boolean;
    mode: "lock" | "void" | "discount";
    title: string;
    description: string;
    error: string | null;
    busy: boolean;
    voidReason?: string;
  }>({
    open: false,
    mode: "lock",
    title: "",
    description: "",
    error: null,
    busy: false,
  });

  useEffect(() => {
    if (!storeId || posPolicy.autoLockMinutes <= 0 || posLocked) return;
    const ms = posPolicy.autoLockMinutes * 60 * 1000;
    let timer = window.setTimeout(() => {
      setPosLocked(true);
    }, ms);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setPosLocked(true), ms);
    };
    const events = ["mousemove", "keydown", "mousedown", "touchstart"] as const;
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [storeId, posPolicy.autoLockMinutes, posLocked]);

  // Load active Channel & B2B/Bulk Price Lists (no VIP/Loyalty tiers)
  useEffect(() => {
    if (!storeId) return;
    let active = true;
    void fetch("/api/v1/price-lists", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: PosPriceList[] | { data?: PosPriceList[] } } | null) => {
        if (!active || !body?.data) return;
        const raw = Array.isArray(body.data)
          ? body.data
          : Array.isArray(body.data?.data)
            ? body.data.data
            : [];
        const usable = raw.filter((pl) => pl.is_active !== false);
        setPriceLists(usable);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storeId]);

  // Load SKU/bulk qty tiers for selected Price List
  useEffect(() => {
    if (!storeId || !activePriceListId) {
      setPriceListItems([]);
      return;
    }
    let active = true;
    void fetch(
      `/api/v1/price-lists/${encodeURIComponent(activePriceListId)}/items?store_id=${encodeURIComponent(storeId)}`,
      { credentials: "include", headers: { Accept: "application/json" } },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { items?: PosPriceListItem[] } | PosPriceListItem[] } | null) => {
        if (!active) return;
        const raw = Array.isArray(body?.data)
          ? body.data
          : Array.isArray(body?.data?.items)
            ? body.data.items
            : [];
        setPriceListItems(
          raw.map((row) => ({
            id: row.id,
            store_item_id: row.store_item_id,
            min_qty: Number(row.min_qty ?? 1),
            mrp_paise: row.mrp_paise ?? null,
            selling_price_paise: Number(row.selling_price_paise ?? 0),
          })),
        );
      })
      .catch(() => {
        if (active) setPriceListItems([]);
      });
    return () => {
      active = false;
    };
  }, [storeId, activePriceListId]);

  // Auto-switch Price List when an attached customer has a custom rate card (price_list_id)
  useEffect(() => {
    const custListId = customer?.price_list_id;
    if (custListId && priceLists.some((pl) => pl.id === custListId)) {
      if (activePriceListId !== custListId) {
        setActivePriceListId(custListId);
        setAutoSwitchedPriceList(true);
        const matched = priceLists.find((pl) => pl.id === custListId);
        if (matched && customer?.name) {
          showNotice(`Switched rate card to "${matched.name}" for ${customer.name}.`, "ok");
        }
      }
    } else if (!customer && autoSwitchedPriceList) {
      setActivePriceListId("");
      setAutoSwitchedPriceList(false);
    }
  }, [customer?.id, customer?.price_list_id, priceLists]);

  async function lookupSingleGiftCard() {
    const cleanCode = giftCardCode.trim().toUpperCase();
    if (!cleanCode) {
      setGiftCardError("Enter a gift card code first.");
      return;
    }
    setGiftCardChecking(true);
    setGiftCardError(null);
    setGiftCardRequiresPin(false);
    try {
      const res = await fetch("/api/v1/gift-cards/lookup", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          code: cleanCode,
          ...(giftCardPin.trim() ? { pin: giftCardPin.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { valid?: boolean; card?: GiftCardLookupCard; requires_pin?: boolean; error?: string };
        error?: { message?: string; details?: { requires_pin?: boolean; card?: GiftCardLookupCard } };
      } | null;
      if (!res.ok || body?.data?.valid === false) {
        const reqPin = Boolean(body?.data?.requires_pin || body?.error?.details?.requires_pin);
        setGiftCardRequiresPin(reqPin);
        setGiftCardInfo(body?.data?.card ?? body?.error?.details?.card ?? null);
        setGiftCardError(body?.error?.message || body?.data?.error || "Gift card lookup failed.");
        return;
      }
      if (body?.data?.card) {
        setGiftCardInfo(body.data.card);
        setGiftCardCode(body.data.card.code);
        setGiftCardError(null);
        showNotice(`Gift Card ${body.data.card.code}: ${formatInr(body.data.card.balance_paise)} available.`, "ok");
      }
    } catch {
      setGiftCardError("Could not verify gift card. Check connection and try again.");
    } finally {
      setGiftCardChecking(false);
    }
  }

  async function lookupSplitGiftCard(rowIndex: number) {
    const row = splitPayments[rowIndex];
    const cleanCode = (row?.giftCardCode ?? "").trim().toUpperCase();
    if (!cleanCode) {
      setSplitPayments((prev) =>
        prev.map((r, i) => (i === rowIndex ? { ...r, giftCardError: "Enter gift card code." } : r)),
      );
      return;
    }
    setSplitPayments((prev) =>
      prev.map((r, i) => (i === rowIndex ? { ...r, giftCardChecking: true, giftCardError: null } : r)),
    );
    try {
      const res = await fetch("/api/v1/gift-cards/lookup", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          code: cleanCode,
          ...(row?.giftCardPin?.trim() ? { pin: row.giftCardPin.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { valid?: boolean; card?: GiftCardLookupCard; error?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok || body?.data?.valid === false || !body?.data?.card) {
        const msg = body?.error?.message || body?.data?.error || "Gift card lookup failed.";
        setSplitPayments((prev) =>
          prev.map((r, i) => (i === rowIndex ? { ...r, giftCardChecking: false, giftCardInfo: null, giftCardError: msg } : r)),
        );
        return;
      }
      const card = body.data.card;
      const otherPaise = splitPayments
        .filter((_, i) => i !== rowIndex)
        .reduce((sum, p) => sum + Math.round((Number(p.amountRupees) || 0) * 100), 0);
      const remPaise = Math.max(0, totalDuePaise - otherPaise);
      const autoApplyPaise = Math.min(card.balance_paise, remPaise > 0 ? remPaise : totalDuePaise);
      setSplitPayments((prev) =>
        prev.map((r, i) =>
          i === rowIndex
            ? {
                ...r,
                giftCardCode: card.code,
                giftCardInfo: card,
                giftCardError: null,
                giftCardChecking: false,
                amountRupees: r.amountRupees ? r.amountRupees : (autoApplyPaise / 100).toFixed(2),
              }
            : r,
        ),
      );
      showNotice(`Gift Card ${card.code}: ${formatInr(card.balance_paise)} available.`, "ok");
    } catch {
      setSplitPayments((prev) =>
        prev.map((r, i) =>
          i === rowIndex ? { ...r, giftCardChecking: false, giftCardError: "Network error checking gift card." } : r,
        ),
      );
    }
  }

  async function pay(overridePin?: string) {
    if (!storeId || total === 0) return;
    const method = payMethod;
    if (!shiftOpen && posPolicy.requireOpenShift) {
      showNotice("An open shift is required before billing on POS. Please open a shift first.", "error");
      return;
    }
    const discountPaise = manualDiscountPaise;
    if (discountPaise > 0 && total > 0) {
      const appliedPct = (discountPaise / total) * 100;
      if (appliedPct > posPolicy.maxCashierDiscountPercent + 0.001) {
        showNotice(
          `Manual discount (${appliedPct.toFixed(1)}%) exceeds the maximum allowed limit of ${posPolicy.maxCashierDiscountPercent}%.`,
          "error",
        );
        return;
      }
      if (posPolicy.requirePinForDiscount && !overridePin) {
        setPinModal({
          open: true,
          mode: "discount",
          title: "Supervisor PIN Required",
          description: `Enter Web POS PIN to authorize the ₹${(discountPaise / 100).toFixed(2)} manual discount.`,
          error: null,
          busy: false,
        });
        return;
      }
    }
    const payable = totalDuePaise;

    let finalPayments:
      | {
          method: string;
          amount_paise: number;
          reference?: string;
          gift_card_code?: string;
          gift_card_pin?: string;
        }[]
      | undefined = undefined;
    let cashTender = 0;

    const actualMethod = payMethod === "upi_qr" ? "upi" : payMethod;

    if (isSplitTender) {
      const nonZeroRows = splitPayments.filter((row) => Number(row.amountRupees) > 0);
      for (const row of nonZeroRows) {
        if (row.method === "gift_voucher") {
          const code = (row.giftCardCode ?? "").trim().toUpperCase();
          if (!code) {
            showNotice("Enter and verify the Gift Card code for the Gift Card split tender row.", "error");
            return;
          }
          const amtPaise = Math.round(Number(row.amountRupees) * 100);
          if (row.giftCardInfo && amtPaise > row.giftCardInfo.balance_paise) {
            showNotice(
              `Gift Card ${code} balance is ${formatInr(row.giftCardInfo.balance_paise)}, which is less than ${formatInr(amtPaise)}.`,
              "error",
            );
            return;
          }
        }
      }
      const activeRows = nonZeroRows.map((row) => {
        const cleanCode = (row.giftCardCode ?? "").trim().toUpperCase();
        const cleanPin = (row.giftCardPin ?? "").trim();
        return {
          method: (row.method as string) === "upi_qr" ? "upi" : row.method,
          amount_paise: Math.round(Number(row.amountRupees) * 100),
          ...(row.method === "gift_voucher" && cleanCode
            ? {
                gift_card_code: cleanCode,
                reference: cleanCode,
                ...(cleanPin ? { gift_card_pin: cleanPin } : {}),
              }
            : {}),
        };
      });
      const enteredTotal = activeRows.reduce((sum, r) => sum + r.amount_paise, 0);
      if (enteredTotal < payable) {
        showNotice(`Payment is short. Total due: ₹${(payable / 100).toFixed(2)}, entered: ₹${(enteredTotal / 100).toFixed(2)}`, "error");
        return;
      }
      const cashPart = activeRows.find((r) => r.method === "cash");
      cashTender = cashPart ? cashPart.amount_paise : 0;
      finalPayments = activeRows;
    } else {
      const typed = Math.round(Number(tenderRupees || 0) * 100);
      cashTender = actualMethod === "cash" ? Math.max(typed, payable) : 0;
      if (actualMethod === "gift_voucher") {
        const cleanCode = giftCardCode.trim().toUpperCase();
        if (!cleanCode) {
          showNotice("Enter a Gift Card code and check its balance before completing payment.", "error");
          return;
        }
        if (giftCardInfo && giftCardInfo.balance_paise < payable) {
          showNotice(
            `Gift Card balance (${formatInr(giftCardInfo.balance_paise)}) is less than bill due (${formatInr(payable)}). Use "Apply & Split Remaining" to combine with Cash/UPI/Card.`,
            "error",
          );
          return;
        }
        const cleanPin = giftCardPin.trim();
        finalPayments = [
          {
            method: "gift_voucher",
            amount_paise: payable,
            gift_card_code: cleanCode,
            reference: cleanCode,
            ...(cleanPin ? { gift_card_pin: cleanPin } : {}),
          },
        ];
      } else if (actualMethod !== "cash") {
        finalPayments = [{ method: actualMethod, amount_paise: payable }];
      }
    }

    const payload = {
      client_uuid: clientUuid,
      cash_tender_paise: cashTender,
      customer_id: customer?.id ?? null,
      ...(activePriceListId ? { price_list_id: activePriceListId } : {}),
      loyalty_points: customer && loyaltyCalculation.appliedPoints > 0 ? loyaltyCalculation.appliedPoints : 0,
      discount_paise: discountPaise,
      discount_reason: discountPaise > 0 ? (discountReason.trim() || (discountMode === "percent" ? `${discountRupees}% POS Discount` : `₹${discountRupees} POS Discount`)) : discountReason,
      shipping_paise: shippingPaise,
      ...(appliedCoupon ? { coupon_code: appliedCoupon.code } : {}),
      lines: entries.map((item) => {
        const chosen = linePrices[item.id];
        const tier = !chosen ? resolvePriceListTier(item.id, lines[item.id] ?? 1) : null;
        const unitPaise = effectivePricePaise(item);
        const explicitBatchId = lineBatches[item.id] || undefined;
        const activeBatch = getSelectedBatch(item);
        return {
          store_item_id: item.id,
          qty: lines[item.id],
          batch_number: activeBatch?.batch_number ?? item.batchNumber ?? null,
          expires_on: activeBatch?.expiry_date ?? item.expiresOn ?? null,
          ...(explicitBatchId ? { batch_id: explicitBatchId } : {}),
          ...(unitPaise !== item.paise
            ? {
                unit_price_paise: unitPaise,
                price_reason: chosen
                  ? `${chosen.label} price tier selected at POS`
                  : `${activePriceList?.name ?? "Price List"} (min qty ${tier?.min_qty ?? 1})`,
              }
            : {}),
        };
      }),
      ...(finalPayments ? { payments: finalPayments } : {}),
      ...(activeTerminalId ? { terminal_id: activeTerminalId } : {}),
      oversell: false,
    };
    async function queueOfflineSale() {
      const usesOnlineOnlyMethod = isSplitTender
        ? splitPayments.some(
            (row) =>
              ((row.method as string) === "upi_qr" || (row.method as string) === "gift_voucher") &&
              Math.round((Number(row.amountRupees) || 0) * 100) > 0,
          )
        : method === "upi_qr" || method === "gift_voucher";
      if (usesOnlineOnlyMethod) {
        showNotice("Online payment methods require an internet connection. Use Cash while offline.", "error");
        return;
      }
      const offlineNum = `OFF-${Date.now().toString().slice(-6)}`;
      const offlineLines = payload.lines.map((l) => {
        const catItem = catalog.find((c) => c.id === l.store_item_id);
        const unitPaise = l.unit_price_paise ?? catItem?.paise ?? 0;
        return {
          ...l,
          name: catItem?.name ?? "Item",
          unit_price_paise: unitPaise,
          total_paise: Math.round(unitPaise * l.qty),
        };
      });
      await saveOutbox({
        client_uuid: clientUuid,
        provisional_number: offlineNum,
        rung_up_at: new Date().toISOString(),
        cash_tender_paise: payable,
        total_paise: payable,
        customer_id: customer?.id ?? null,
        customer_name: customer?.name ?? "Walk-in Customer",
        discount_paise: payload.discount_paise ?? 0,
        discount_reason: payload.discount_reason ?? undefined,
        shipping_paise: shippingPaise,
        coupon_code: appliedCoupon?.code ?? null,
        terminal_id: activeTerminalId ?? null,
        oversell: false,
        payments: finalPayments ?? [{ method: "cash", amount_paise: payable }],
        lines: offlineLines.map(({ store_item_id, name, qty, unit_price_paise }) => ({
          store_item_id,
          name,
          qty,
          unit_price_paise,
        })),
      });
      const provisionalReceipt: ReceiptData = {
        number: offlineNum,
        store: storeName || brandConfig.app_name,
        created_at: new Date().toISOString(),
        subtotal_paise: offlineTaxEstimate ? offlineTaxEstimate.taxable_paise : total,
        discount_paise: (payload.discount_paise ?? 0) + couponDiscountPaise + loyaltyDiscountPaise,
        cgst_paise: quoteCgstPaise,
        sgst_paise: quoteSgstPaise,
        igst_paise: quoteIgstPaise,
        cess_paise: quoteCessPaise,
        shipping_paise: shippingPaise,
        round_off_paise: quoteRoundOffPaise,
        total_paise: payable,
        payment_method: isSplitTender ? "Split" : actualMethod,
        order_type: "Offline POS",
        customer_name: customer?.name ?? "Walk-in Customer",
        is_provisional: true,
        lines: offlineLines.map((l) => ({
          name: l.name,
          qty: l.qty,
          unit_price_paise: l.unit_price_paise,
          total_paise: l.total_paise,
        })),
        footer: receiptFooter || "OFFLINE PROVISIONAL BILL — PENDING CLOUD SYNC",
      };
      setActiveReceipt(provisionalReceipt);
      const isCashOfflineSale =
        actualMethod === "cash" ||
        Boolean(finalPayments?.some((p) => p.method === "cash" && p.amount_paise > 0));
      const offlinePrintMode = posPolicy.receiptPrintMode;
      let offlineNotice = `Recorded offline (${offlineNum}). Provisional bill queued for sync.`;

      if (offlinePrintMode === "preview") {
        setReceiptModalOpen(true);
        if (isCashOfflineSale) {
          void kickCashDrawer();
        }
        offlineNotice = `Recorded offline (${offlineNum}). Receipt preview opened & queued for sync.`;
      } else if (offlinePrintMode === "silent_thermal") {
        const offlineEscPosLines = [
          (storeName || brandConfig.app_name).toUpperCase(),
          "OFFLINE PROVISIONAL BILL",
          `Bill: ${offlineNum}`,
          `Date: ${new Date().toLocaleString("en-IN")}`,
          "--------------------------------",
          ...offlineLines.map(
            (l) => `${l.qty} x ${l.name}  Rs.${(l.total_paise / 100).toFixed(2)}`,
          ),
          "--------------------------------",
          `TOTAL: Rs.${(payable / 100).toFixed(2)}`,
          receiptFooter || "OFFLINE PROVISIONAL BILL - PENDING SYNC",
        ].join("\n");

        const localRes = await pushOfflineEscPosToLocalAgent({
          jobId: offlineNum,
          text: offlineEscPosLines,
          cut: "partial",
          drawer: isCashOfflineSale,
        });
        if (localRes.ok) {
          offlineNotice = `Recorded offline (${offlineNum}). Provisional bill printed via ${brandConfig.short_name} Printer App & queued for sync.`;
        } else {
          printThermalReceipt(provisionalReceipt, printerLifecycle.paperWidth);
          if (isCashOfflineSale) {
            void kickCashDrawer();
          }
          offlineNotice = `Recorded offline (${offlineNum}). Printer app offline — opened browser print & queued for sync.`;
        }
      } else {
        printThermalReceipt(provisionalReceipt, printerLifecycle.paperWidth);
        if (isCashOfflineSale) {
          void kickCashDrawer();
        }
        offlineNotice = `Recorded offline (${offlineNum}). Provisional bill sent to browser print & queued for sync.`;
      }
      setPendingSyncCount((prev) => prev + 1);
      showNotice(offlineNotice, "ok");
      resetCartState();
      setClientUuid(crypto.randomUUID());
      setPanel(null);
    }

    let response: Response;
    try {
      response = await fetch(`/api/v1/stores/${storeId}/sales`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
          ...(overridePin ? { "X-Cashier-Pin": overridePin } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch {
      await queueOfflineSale();
      return;
    }
    const body = (await response.json().catch(() => ({}))) as {
      data?: { id: string; number: string; print_jobs?: PrintJobItem[]; cloud_agent_online?: boolean };
      error?: { code?: string; message?: string };
    };
    if (response.status === 503 && body?.error?.code === "network.offline") {
      await queueOfflineSale();
      return;
    }
    if (!response.ok) {
      const errCode = String(body.error?.code ?? "").toLowerCase();
      const rawMsg = body.error?.message ?? "Sale was not completed.";
      const isBatchErr =
        errCode.includes("batch") ||
        errCode.includes("expir") ||
        errCode.includes("recall") ||
        /batch|expir|recalled/i.test(rawMsg);
      const displayMsg = isBatchErr
        ? `Batch validation blocked: ${rawMsg} Switch the batch pill on the cart line to an active unexpired batch.`
        : rawMsg;
      showNotice(displayMsg, "error");
      if (isBatchErr) {
        showToast(displayMsg, "error", 6000);
      }
      if (rawMsg.includes("shift")) setShiftOpen(false);
      return;
    }
    if (settings.tapSound) playPosSound("chime", settings.soundVolume);
    if (!body.data?.id || claimOrderAnnouncement(`paid:${body.data.id}`)) {
      showToast(`Order ${body.data?.number ?? "new"} placed.`, "ok", 3000);
    }
    const completedSaleId = body.data?.id ?? null;
    const orderNum = body.data?.number ?? "";
    const queuedJobs = Array.isArray(body.data?.print_jobs) ? body.data.print_jobs : [];
    const cloudAgentOnline = Boolean(body.data?.cloud_agent_online);
    const currentPrintMode = posPolicy.receiptPrintMode;

    setLastSaleId(completedSaleId);
    setLastSaleNumber(orderNum || null);
    setLastVoidSlip(null);
    setCatalog((prev) =>
      prev.map((item) => {
        const soldQty = lines[item.id] ?? 0;
        if (soldQty > 0 && item.trackStock !== false) {
          const nextOnHand = Math.max(0, Number(item.onHand ?? 0) - soldQty);
          const nextAvailable = Math.max(0, getEffectiveAvailable(item) - soldQty);
          return {
            ...item,
            onHand: nextOnHand,
            available: nextAvailable,
            isAvailable: nextAvailable > 0.0001,
          };
        }
        return item;
      }),
    );
    resetCartState();
    setClientUuid(crypto.randomUUID());
    setPanel(null);
    void loadPosOrders({ quiet: true });
    try {
      window.dispatchEvent(new CustomEvent("selfx-new-order", { detail: { id: completedSaleId, storeId } }));
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const bc = new BroadcastChannel("selfx_orders_sync");
        bc.postMessage({ type: "NEW_POS_SALE", saleId: completedSaleId, number: orderNum, storeId });
        bc.close();
      }
    } catch {
      // ignore broadcast errors
    }

    if (completedSaleId) {
      if (currentPrintMode === "silent_thermal") {
        setPrintFallbackPrompt(null);
        setPrintFallbackSaleId(null);

        if (queuedJobs.length > 0) {
          setPrintStatus({
            type: "queued",
            message: `Printing receipt for order ${orderNum}...`,
          });
          const pushResult = await pushPrintJobsDirect(queuedJobs, csrf());
          if (pushResult.pushed > 0 && pushResult.failed === 0 && !pushResult.offline) {
            setPrintStatus({
              type: "success",
              message: `Receipt printed instantly for order ${orderNum}`,
            });
            showToast(`Receipt sent to ${brandConfig.short_name} Printer App (silent thermal).`, "ok", 2500);
            setTimeout(() => {
              setPrintStatus(null);
            }, 5000);
          } else {
            let handledByCloudAgent = false;
            if (cloudAgentOnline && storeId) {
              await new Promise((resolve) => setTimeout(resolve, 1200));
              try {
                const checkRes = await fetch(
                  `/api/v1/print-jobs?store_id=${encodeURIComponent(storeId)}&status=queued&limit=25`,
                  { credentials: "include", headers: { Accept: "application/json" } },
                );
                if (checkRes.ok) {
                  const checkBody = (await checkRes.json().catch(() => null)) as {
                    data?: { id: string }[];
                  } | null;
                  const stillQueuedIds = new Set((checkBody?.data ?? []).map((j) => j.id));
                  handledByCloudAgent = queuedJobs.every((j) => !stillQueuedIds.has(j.id));
                }
              } catch {
                handledByCloudAgent = false;
              }
            }

            if (handledByCloudAgent) {
              setPrintStatus({
                type: "success",
                message: `Receipt sent to Store Print Agent for order ${orderNum}`,
              });
              showToast(`Receipt sent to ${brandConfig.short_name} Printer App (silent thermal).`, "ok", 2500);
              setTimeout(() => {
                setPrintStatus(null);
              }, 5000);
            } else {
              setPrintStatus(null);
              const offlineMsg = "Printer app offline — receipt queued";
              showToast(offlineMsg, "error", 5000);
              setPrintFallbackPrompt(offlineMsg);
              setPrintFallbackSaleId(completedSaleId);
            }
          }
        } else {
          setPrintStatus(null);
          const noPrinterMsg = "Printer app offline — no thermal printer connected";
          showToast(noPrinterMsg, "error", 5000);
          setPrintFallbackPrompt(noPrinterMsg);
          setPrintFallbackSaleId(completedSaleId);
        }
      } else if (currentPrintMode === "browser_direct") {
        // Do NOT push to local thermal agent — print cleanly once via browser print dialog.
        setPrintStatus(null);
        void printSaleInBrowser(completedSaleId);
      } else {
        // "preview" mode: Do NOT push to local thermal agent — open receipt preview modal cleanly.
        setPrintStatus(null);
        void openPosReceipt(completedSaleId);
      }
    }
  }

  async function sendParked() {
    if (!storeId) {
      showNotice("Sign in to the store before sending parked bills.", "error");
      return;
    }
    const parked = await readOutbox();
    if (parked.length === 0) {
      setPendingSyncCount(0);
      await refreshOfflineSyncStatus();
      showNotice("All sales are synced.", "ok");
      return;
    }
    setSyncingOutbox(true);
    try {
      const response = await fetch(`/api/v1/stores/${storeId}/sales/sync`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({ sales: parked }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: { message: string } };
        showNotice(body.error?.message ?? "Parked bills could not be sent.", "error");
        return;
      }
      const json = (await response.json().catch(() => null)) as {
        data?: {
          synced_count?: number;
          rejected_count?: number;
          results?: Array<{ client_uuid?: string; status?: string }>;
        };
      } | null;
      const resultRows = Array.isArray(json?.data?.results) ? json.data.results : null;
      const ackedUuids = resultRows
        ? resultRows
            .filter(
              (r) =>
                typeof r.client_uuid === "string" &&
                r.client_uuid.trim() !== "" &&
                (r.status === "synced" || r.status === "rejected"),
            )
            .map((r) => r.client_uuid as string)
        : parked
            .map((p) => p.client_uuid)
            .filter((id): id is string => typeof id === "string" && id.trim() !== "");
      await removeAckedOutboxItems(ackedUuids);
      const remainingOutbox = await readOutbox();
      setPendingSyncCount(remainingOutbox.length);
      const synced = json?.data?.synced_count ?? ackedUuids.length;
      const rejected = json?.data?.rejected_count ?? 0;
      await refreshOfflineSyncStatus();
      showNotice(
        rejected > 0
          ? `Synced ${synced} offline sale(s); ${rejected} rejected — review in Offline Sales.`
          : remainingOutbox.length > 0
            ? `Synced ${synced} offline sale(s); ${remainingOutbox.length} newly queued bill(s) remain.`
            : `Synced ${synced} offline sale(s) successfully.`,
        rejected > 0 ? "error" : "ok",
      );
      void loadPosOrders({ quiet: true });
    } catch {
      showNotice("Still offline — queued sales remain safely stored on this device.", "error");
    } finally {
      setSyncingOutbox(false);
    }
  }

  async function exchangeBill() {
    if (!storeId || !returnSale || entries.length === 0) return;
    const selectedReturnLines = returnSale.lines
      .map((line) => {
        const soldQty = Math.max(0, Number(line.qty) || 0);
        const chosenQty = Math.min(soldQty, Math.max(0, exchangeReturnQtys[line.id] ?? soldQty));
        return { line, qty: chosenQty };
      })
      .filter((entry) => entry.qty > 0);
    if (selectedReturnLines.length === 0) {
      showNotice("Select at least one returned item quantity greater than 0.", "error");
      return;
    }
    const returnedCreditPaise = selectedReturnLines.reduce((sum, { line, qty }) => {
      const soldQty = Number(line.qty) || 1;
      const unitPaise =
        line.unit_price_paise ??
        (line.line_total_paise != null && soldQty > 0 ? Math.round(line.line_total_paise / soldQty) : 0);
      return sum + Math.round(unitPaise * qty);
    }, 0);
    const netDiffPaise = total - returnedCreditPaise;

    const response = await fetch(`/api/v1/sales/${returnSale.id}/exchange`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        reason: "Exchange",
        client_uuid: crypto.randomUUID(),
        cash_tender_paise: Math.max(0, netDiffPaise),
        lines: selectedReturnLines.map(({ line, qty }) => ({ sale_line_id: line.id, qty })),
        replacement: entries.map((item) => ({ store_item_id: item.id, qty: lines[item.id] })),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: { sale?: { number: string } };
      error?: { message?: string };
    };
    showNotice(
      response.ok ? `Exchange ${body.data?.sale?.number ?? ""}`.trim() : (body.error?.message ?? "The exchange was not completed."),
      response.ok ? "ok" : "error",
    );
    if (response.ok) {
      resetCartState();
      setReturnSale(null);
      setExchangeReturnQtys({});
    }
  }

  const HOLD_META_STORAGE_KEY = "selfx-pos-hold-meta-v1";

  function readHoldMetaMap(): Record<string, HeldDraftMeta> {
    if (typeof window === "undefined") return {};
    try {
      const raw = window.localStorage.getItem(HOLD_META_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, HeldDraftMeta>) : {};
    } catch {
      return {};
    }
  }

  function writeHoldMetaMap(map: Record<string, HeldDraftMeta>) {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(HOLD_META_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function park() {
    const bill = catalog.filter((item) => (lines[item.id] ?? 0) > 0);
    if (!storeId || bill.length === 0) return;
    const holdMeta: HeldDraftMeta = {
      customer_id: customer?.id ?? null,
      customer_name: customer?.name ?? null,
      coupon_code: appliedCoupon?.code || promoCode.trim().toUpperCase() || null,
      discount: discountRupees || "",
      discount_mode: discountMode,
      notes: discountReason || "",
    };
    try {
      const response = await fetch(`/api/v1/stores/${storeId}/holds`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          label: customer ? `${customer.name} (${count} items)` : `Counter (${count} items)`,
          lines: bill.map((item) => ({ store_item_id: item.id, qty: lines[item.id] })),
          customer_id: holdMeta.customer_id,
          coupon_code: holdMeta.coupon_code,
          discount: holdMeta.discount,
          discount_mode: holdMeta.discount_mode,
          notes: holdMeta.notes,
        }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        const errMsg = errBody?.error?.message || errBody?.message;
        showNotice(errMsg || "Could not park/hold bill.", "error");
        return;
      }
      const createdBody = (await response.json().catch(() => null)) as { data?: { id?: string } } | null;
      const createdHoldId = createdBody?.data?.id;
      if (createdHoldId) {
        const metaMap = readHoldMetaMap();
        metaMap[createdHoldId] = holdMeta;
        writeHoldMetaMap(metaMap);
      }
      resetCartState();
      showNotice("Bill parked in drafts.", "ok");
      const parked = await fetch(`/api/v1/stores/${storeId}/holds`, { credentials: "include", headers: { Accept: "application/json" } });
      if (parked.ok) {
        const rawHolds = ((await parked.json()) as { data: HeldDraft[] }).data || [];
        const metaMap = readHoldMetaMap();
        setHolds(rawHolds.map((h) => ({ ...h, meta: h.meta ?? metaMap[h.id] ?? null })));
      }
    } catch {
      showNotice("Could not park/hold bill. Check your connection and try again.", "error");
    }
  }

  async function recall(hold: HeldDraft) {
    if (!storeId) return;
    const hasActiveCart = Object.values(lines).some((q) => q > 0);
    if (hasActiveCart) {
      const ok = await confirmAction({
        title: "Replace active cart?",
        message: "Recalling this held bill will overwrite the items and discounts currently in your register cart.",
        confirmLabel: "Replace Cart",
        cancelLabel: "Keep Current Cart",
        tone: "warning",
      });
      if (!ok) return;
    }

    const metaMap = readHoldMetaMap();
    const meta: HeldDraftMeta | null = hold.meta ?? metaMap[hold.id] ?? null;

    resetCartState();
    const next: Record<string, number> = {};
    hold.lines.forEach((line) => {
      next[line.store_item_id] = line.qty;
    });
    setLines(next);

    if (meta) {
      if (meta.discount_mode === "percent" || meta.discount_mode === "rupees") {
        setDiscountMode(meta.discount_mode);
      }
      if (meta.discount) {
        setDiscountRupees(meta.discount);
      }
      if (meta.notes) {
        setDiscountReason(meta.notes);
      }
      if (meta.coupon_code) {
        setPromoCode(meta.coupon_code);
      }
      if (meta.customer_id) {
        const existingCust = customers.find((c) => c.id === meta.customer_id);
        if (existingCust) {
          setCustomer(existingCust);
        } else {
          try {
            const custRes = await fetch(`/api/v1/customers?q=${encodeURIComponent(meta.customer_name || "")}`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            if (custRes.ok) {
              const list = ((await custRes.json()) as { data?: { id: string; name: string; phone_e164?: string | null; email?: string | null; gstin?: string | null; loyalty_points?: number }[] }).data || [];
              const found = list.find((c) => c.id === meta.customer_id);
              if (found) {
                setCustomer(found);
              } else if (meta.customer_name) {
                setCustomer({ id: meta.customer_id, name: meta.customer_name });
              }
            }
          } catch {
            if (meta.customer_name) {
              setCustomer({ id: meta.customer_id, name: meta.customer_name });
            }
          }
        }
      }
      if (meta.coupon_code) {
        const recalledSubtotal = catalog.reduce(
          (sum, item) => sum + effectivePricePaise(item) * (next[item.id] ?? 0),
          0,
        );
        if (recalledSubtotal > 0) {
          try {
            const cRes = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/pos/coupons/validate`, {
              method: "POST",
              credentials: "include",
              headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
              body: JSON.stringify({
                code: meta.coupon_code,
                subtotal_paise: recalledSubtotal,
                customer_id: meta.customer_id || undefined,
              }),
            });
            if (cRes.ok) {
              const cJson = (await cRes.json().catch(() => null)) as {
                data?: { code?: string; discount_paise?: number; kind?: string; value?: number; description?: string };
              } | null;
              if (cJson?.data && (cJson.data.discount_paise ?? 0) > 0) {
                setAppliedCoupon({
                  code: cJson.data.code || meta.coupon_code,
                  discountPaise: Number(cJson.data.discount_paise ?? 0),
                  kind: cJson.data.kind,
                  value: cJson.data.value,
                  description: cJson.data.description,
                });
              }
            }
          } catch {
            // Keep promo code populated so cashier can retry if needed
          }
        }
      }
    }

    await fetch(`/api/v1/stores/${storeId}/holds/${hold.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
    });
    if (metaMap[hold.id]) {
      delete metaMap[hold.id];
      writeHoldMetaMap(metaMap);
    }
    setHolds((current) => current.filter((row) => row.id !== hold.id));
    setPanel(null);
    showNotice("Held bill recalled to register.", "ok");
  }

  async function voidLast(overridePin?: string, overrideReason?: string) {
    if (!lastSaleId) return;
    const reason =
      overrideReason ??
      (await promptAction({
        title: "Void Last Bill",
        message: "Enter the reason for voiding this completed bill:",
        placeholder: "e.g., Wrong item scanned, customer cancelled",
        confirmLabel: "Continue",
        required: true,
      }));
    if (!reason || !reason.trim()) return;
    if (posPolicy.requirePinForVoid && !overridePin) {
      setPinModal({
        open: true,
        mode: "void",
        title: "Supervisor / Cashier PIN Required",
        description: "Enter Web POS PIN to void the completed bill.",
        error: null,
        busy: false,
        voidReason: reason,
      });
      return;
    }
    const response = await fetch(`/api/v1/sales/${lastSaleId}/void`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": csrf(),
        ...(overridePin ? { "X-Cashier-Pin": overridePin } : {}),
      },
      body: JSON.stringify({ reason }),
    });
    const body = (await response.json()) as { error?: { message: string } };
    showNotice(response.ok ? "Bill voided." : (body.error?.message ?? "The bill was not voided."), response.ok ? "ok" : "error");
    if (response.ok) {
      const voidInfo = {
        saleId: lastSaleId,
        saleNumber: lastSaleNumber || `BILL-${lastSaleId.slice(-6).toUpperCase()}`,
        reason,
        voidedAt: new Date().toISOString(),
      };
      setLastVoidSlip(voidInfo);
      setLastSaleId(null);
      setLastSaleNumber(null);
      if (printerLifecycle.autoPrintVoid) {
        void checkAgentStatus().then((agentUp) => {
          if (!agentUp) {
            printVoidSlip(voidInfo);
          } else {
            showToast("Void slip dispatched to Print Agent.", "ok");
          }
        });
      }
    }
  }

  async function closeShift() {
    if (!storeId) return;
    const notes = [50000, 20000, 10000, 5000, 2000, 1000, 500, 100]
      .map((value) => ({ value_paise: value, count: Number(noteCounts[value] || 0) }))
      .filter((note) => note.count > 0);
    const countedFromNotes = notes.reduce((sum, note) => sum + note.value_paise * note.count, 0);
    const actual = notes.length > 0 ? countedFromNotes : Math.round(Number(countedRupees || 0) * 100);
    const response = await fetch(`/api/v1/stores/${storeId}/shifts/close`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({ actual_cash_paise: actual, ...(notes.length > 0 ? { denominations: notes } : {}) }),
    });
    const body = (await response.json()) as { data?: { expected_cash_paise: number; difference_paise: number }; error?: { message: string } };
    if (!response.ok) {
      showNotice(body.error?.message ?? "The shift was not closed.", "error");
      return;
    }
    setShiftOpen(false);
    setPanel(null);
    showNotice(`Expected ${formatInr(body.data?.expected_cash_paise ?? 0)}. Difference ${formatInr(body.data?.difference_paise ?? 0)}.`, "ok");
    if (printerLifecycle.autoPrintShiftZ) {
      const agentUp = await checkAgentStatus();
      if (agentUp) {
        showToast("Shift Close Z-Report queued to Print Agent.", "ok");
      } else {
        printShiftReport({
          closingCashPaise: actual,
          expectedCashPaise: body.data?.expected_cash_paise ?? shiftSummary?.cash_drawer?.expected_paise ?? 0,
          differencePaise: body.data?.difference_paise ?? 0,
          isZReport: true,
        });
      }
    }
  }

  async function findInvoice() {
    if (!storeId || returnNumber.trim() === "") return;
    const response = await fetch(`/api/v1/stores/${storeId}/sales/find?number=${encodeURIComponent(returnNumber.trim())}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      showNotice("Invoice not found.", "error");
      setReturnSale(null);
      setExchangeReturnQtys({});
      return;
    }
    const body = (await response.json().catch(() => ({}))) as {
      data?: { id: string; lines: { id: string; name: string; qty: string; unit_price_paise?: number; line_total_paise?: number }[] };
    };
    if (!body.data) {
      showNotice("Invoice details could not be loaded.", "error");
      setReturnSale(null);
      setExchangeReturnQtys({});
      return;
    }
    setReturnSale(body.data);
    const initialQtys: Record<string, number> = {};
    for (const line of body.data.lines ?? []) {
      initialQtys[line.id] = Math.max(0, Number(line.qty) || 1);
    }
    setExchangeReturnQtys(initialQtys);
  }

  async function returnLine(lineId: string) {
    if (!returnSale) return;
    const matchedLine = returnSale.lines.find((l) => l.id === lineId);
    const soldQty = Math.max(1, Number(matchedLine?.qty) || 1);
    const qtyToReturn = Math.min(soldQty, Math.max(1, exchangeReturnQtys[lineId] ?? soldQty));
    const response = await fetch(`/api/v1/sales/${returnSale.id}/returns`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({ reason: "Customer return", lines: [{ sale_line_id: lineId, qty: qtyToReturn }] }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      data?: { number: string; refund_paise?: number };
      error?: { message?: string };
    };
    showNotice(response.ok ? `Credit note ${body.data?.number ?? ""}`.trim() : (body.error?.message ?? "Return was not accepted."), response.ok ? "ok" : "error");
    if (response.ok) {
      const unitPaise =
        matchedLine?.unit_price_paise ??
        (matchedLine?.line_total_paise != null && soldQty > 0 ? Math.round(matchedLine.line_total_paise / soldQty) : 0);
      const cn = {
        creditNoteNumber: body.data?.number || `CN-${Date.now().toString().slice(-5)}`,
        originalInvoice: returnNumber || returnSale.id.slice(0, 8),
        itemName: matchedLine?.name || "Returned Item",
        qty: qtyToReturn,
        amountPaise: body.data?.refund_paise ?? Math.round(unitPaise * qtyToReturn),
        reason: "Customer return",
        createdAt: new Date().toISOString(),
      };
      setLastCreditNote(cn);
      if (printerLifecycle.autoPrintReturn) {
        const agentUp = await checkAgentStatus();
        if (agentUp) {
          showToast(`Credit Note ${cn.creditNoteNumber} sent to Print Agent.`, "ok");
        } else {
          printCreditNoteSlip(cn);
        }
      }
    }
  }

  async function attachCustomer(override?: { name: string; phone: string; email?: string; gstin?: string }) {
    const payloadName = (override?.name ?? customerQuery).trim();
    const payloadPhone = (override?.phone ?? customerQuery).trim();
    if (!payloadName) {
      setQuickCustError("Customer name is required.");
      return;
    }
    setQuickCustSaving(true);
    setQuickCustError(null);
    try {
      const response = await fetch("/api/v1/customers", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          name: payloadName,
          phone: payloadPhone || undefined,
          email: override?.email?.trim() || undefined,
          gstin: override?.gstin?.trim() || undefined,
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (!override && customerQuery.trim()) {
          const found = await fetch(`/api/v1/customers?q=${encodeURIComponent(customerQuery)}`, { credentials: "include", headers: { Accept: "application/json" } });
          if (found.ok) {
            const body = (await found.json()) as { data: { id: string; name: string; phone_e164?: string | null }[] };
            if (body.data[0]) {
              setCustomer(body.data[0]);
              setPanel(null);
              return;
            }
          }
        }
        setQuickCustError(json?.error?.message || "Could not create customer.");
        return;
      }
      const created = json.data as { id: string; name: string; phone_e164?: string | null; email?: string | null; gstin?: string | null; loyalty_points?: number };
      setCustomer(created);
      setCustomers((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setCustomerQuickAddMode(false);
      setQuickCustName("");
      setQuickCustPhone("");
      setQuickCustEmail("");
      setQuickCustGstin("");
      setPanel(null);
      showNotice(`Customer "${created.name}" added and selected.`, "ok");
    } finally {
      setQuickCustSaving(false);
    }
  }

  // Group products sharing variant_group_id into a single parent card on the POS grid
  const groupedCatalog = useMemo(() => {
    const seenGroups = new Set<string>();
    const list: (Item & {
      variantCount?: number;
      minPaise?: number;
      maxPaise?: number;
      allVariants?: Item[];
    })[] = [];

    for (const item of catalog) {
      if (item.variant_group_id) {
        if (seenGroups.has(item.variant_group_id)) continue;
        seenGroups.add(item.variant_group_id);
        const siblings = catalog.filter((s) => s.variant_group_id === item.variant_group_id);
        const prices = siblings.map((s) => s.paise);
        const allOutOfStock = siblings.every(isItemOutOfStock);
        const summedAvailable = siblings.reduce((sum, s) => {
          if (isItemOutOfStock(s)) return sum;
          return sum + Math.max(0, getEffectiveAvailable(s));
        }, 0);
        const anyTracked = siblings.some((s) => s.trackStock !== false);
        list.push({
          ...item,
          name: item.variant_parent_name || item.name.replace(/\s*\([^)]*\)\s*$/, ""),
          isPopular: siblings.some((s) => s.isPopular),
          isAvailable: !allOutOfStock,
          trackStock: anyTracked,
          onHand: summedAvailable,
          available: summedAvailable,
          variantCount: siblings.length,
          minPaise: Math.min(...prices),
          maxPaise: Math.max(...prices),
          allVariants: siblings,
        });
      } else {
        list.push(item);
      }
    }
    return list;
  }, [catalog]);

  const visible = groupedCatalog.filter((item) => {
    const text = item.name.toLowerCase().includes(query.toLowerCase()) || item.sku.toLowerCase().includes(query.toLowerCase());
    const matchPopular = !popularOnly || !showPopularInPos || Boolean(item.isPopular);
    return text && matchPopular && (category === "all" || item.category === category) && (brand === "all" || item.brand === brand);
  });
  const pageSize = Math.max(4, Number(settings.pageSize) || 12);
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const pageItems = visible.slice((page - 1) * pageSize, page * pageSize);
  const entries = catalog.filter((item) => (lines[item.id] ?? 0) > 0);
  const total = entries.reduce((sum, item) => sum + effectivePricePaise(item) * (lines[item.id] ?? 0), 0);

  const count = useMemo(() => Object.values(lines).reduce((sum, qty) => sum + qty, 0), [lines]);

  const posSuggestedMatch = useMemo<{ items: Item[]; headline: string }>(() => {
    const inCartIds = new Set(Object.entries(lines).filter(([, q]) => q > 0).map(([id]) => id));
    if (inCartIds.size === 0 || posRecommendationRules.length === 0 || catalog.length === 0) {
      return { items: [], headline: "Suggested add-ons" };
    }
    const itemMap = new Map(catalog.map((it) => [it.id, it]));
    const inCartCategoryIds = new Set<string>();
    const inCartCategoryNames = new Set<string>();
    for (const id of inCartIds) {
      const it = itemMap.get(id);
      if (!it) continue;
      if (it.categoryId) inCartCategoryIds.add(String(it.categoryId));
      if (it.category) inCartCategoryNames.add(it.category.trim().toLowerCase());
    }

    const byPriority = (a: PosRecommendationRule, b: PosRecommendationRule) =>
      (a.priority ?? 100) - (b.priority ?? 100);
    const activePosRules = posRecommendationRules.filter(isPosRuleActive);
    const itemRules = activePosRules
      .filter((r) => r.trigger_type === "item" && r.trigger_item_id && inCartIds.has(r.trigger_item_id))
      .sort(byPriority);
    const categoryRules = activePosRules
      .filter((r) => {
        if (r.trigger_type !== "category" || !r.trigger_category_id) return false;
        if (inCartCategoryIds.has(r.trigger_category_id)) return true;
        const catName = (r.trigger_category?.name || r.trigger_category_name || "").trim().toLowerCase();
        return Boolean(catName) && inCartCategoryNames.has(catName);
      })
      .sort(byPriority);
    const cartValueRules = activePosRules
      .filter((r) => {
        if (r.trigger_type !== "cart_value") return false;
        const thresholdPaise = Number(r.min_cart_paise ?? 0);
        return thresholdPaise > 0 && total >= thresholdPaise;
      })
      .sort((a, b) => {
        const diff = Number(b.min_cart_paise ?? 0) - Number(a.min_cart_paise ?? 0);
        return diff !== 0 ? diff : byPriority(a, b);
      });
    const alwaysRules = activePosRules.filter((r) => r.trigger_type === "always").sort(byPriority);

    const picked: Item[] = [];
    const seen = new Set<string>();
    let matchedHeadline = "";
    for (const rule of [...itemRules, ...categoryRules, ...cartValueRules, ...alwaysRules]) {
      const ids =
        Array.isArray(rule.suggested_item_ids) && rule.suggested_item_ids.length > 0
          ? rule.suggested_item_ids
          : Array.isArray(rule.suggested_items)
            ? rule.suggested_items.map((x) => x.id)
            : [];
      const enforceHideOos = rule.hide_out_of_stock !== false;
      let ruleContributed = false;
      for (const sid of ids) {
        const key = String(sid);
        if (seen.has(key) || inCartIds.has(key)) continue;
        const candidate = itemMap.get(key);
        if (!candidate) continue;
        if (isItemOutOfStock(candidate)) continue;
        if (enforceHideOos && candidate.trackStock !== false && getEffectiveAvailable(candidate) <= 0.0001) {
          continue;
        }
        seen.add(key);
        picked.push(candidate);
        ruleContributed = true;
        if (picked.length >= 8) break;
      }
      if (ruleContributed && !matchedHeadline && rule.headline?.trim()) {
        matchedHeadline = rule.headline.trim();
      }
      if (picked.length >= 8) break;
    }
    return {
      items: picked,
      headline: matchedHeadline || "Suggested add-ons",
    };
  }, [lines, total, posRecommendationRules, catalog]);
  const posSuggestedAddons = posSuggestedMatch.items;
  const posSuggestedHeadline = posSuggestedMatch.headline;

  function add(id: string, qtyDelta = 1): boolean {
    const item = catalog.find((row) => row.id === id);
    if (qtyDelta > 0 && item && isItemOutOfStock(item)) {
      showNotice(`"${item.name}" is Out of Stock.`, "error");
      return false;
    }
    const next = (lines[id] ?? 0) + qtyDelta;
    if (qtyDelta > 0 && item && item.trackStock !== false) {
      const available = getEffectiveAvailable(item);
      if (available <= 0.0001) {
        showNotice(`"${item.name}" is out of stock (0 available).`, "error");
        return false;
      }
      if (next > available + 0.0001) {
        showNotice(`Only ${available} in stock for "${item.name}".`, "error");
        return false;
      }
    }
    if (settings.tapSound) playPosSound(settings.soundTone, settings.soundVolume);
    if (receipt && receiptTone === "error") setReceipt(null);
    setLines((current) => ({ ...current, [id]: Number(((current[id] ?? 0) + qtyDelta).toFixed(3)) }));
    return true;
  }

  function change(id: string, delta: number) {
    if (delta > 0) {
      add(id);
      return;
    }
    if (settings.tapSound) playPosSound(settings.soundTone, settings.soundVolume);
    if (receipt && receiptTone === "error") setReceipt(null);
    setLines((current) => {
      const next = Math.max(0, (current[id] ?? 0) + delta);
      return { ...current, [id]: next };
    });
  }

  async function openCustomers(searchTerm?: string) {
    const q = searchTerm !== undefined ? searchTerm : customerQuery;
    const response = await fetch(`/api/v1/customers?q=${encodeURIComponent(q)}`, { credentials: "include", headers: { Accept: "application/json" } });
    if (response.ok) {
      setCustomers(
        (
          (await response.json()) as {
            data: {
              id: string;
              name: string;
              phone_e164?: string | null;
              email?: string | null;
              gstin?: string | null;
              loyalty_points?: number;
              price_list_id?: string | null;
            }[];
          }
        ).data,
      );
    }
    if (searchTerm === undefined) {
      setCustomerQuickAddMode(false);
      setQuickCustError(null);
    }
    setPanel("customer");
  }

  async function openToday() {
    const response = await fetch("/api/v1/reports/dashboard", { credentials: "include", headers: { Accept: "application/json" } });
    if (response.ok) setTodayPaise(((await response.json()) as { data: { sales_paise: number } }).data.sales_paise);
    setPanel("today");
  }

  const [shippingRupees, setShippingRupees] = useState("0");
  const [promoCode, setPromoCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountPaise: number;
    kind?: string;
    value?: number;
    description?: string;
  } | null>(null);
  const [couponValidating, setCouponValidating] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  function resetCartState() {
    setLines({});
    setLinePrices({});
    setLineBatches({});
    setOpenBatchPickerId(null);
    setLiveQuote(null);
    setCustomer(null);
    setDiscountRupees("");
    setDiscountReason("");
    setLoyaltyPoints("");
    setShippingRupees("0");
    setPromoCode("");
    setAppliedCoupon(null);
    setCouponError(null);
    setTenderRupees("");
    setGiftCardCode("");
    setGiftCardPin("");
    setGiftCardInfo(null);
    setGiftCardError(null);
    setGiftCardRequiresPin(false);
    setIsSplitTender(false);
    setSplitPayments([
      { method: "cash", amountRupees: "" },
      { method: "upi", amountRupees: "" },
    ]);
  }

  useEffect(() => {
    if (total <= 0 && appliedCoupon) {
      setAppliedCoupon(null);
      setCouponError(null);
    }
  }, [total, appliedCoupon]);

  async function applyPromoCode() {
    const cleanCode = promoCode.trim().toUpperCase();
    if (!cleanCode) return;
    if (!storeId) {
      setCouponError("Select a store before applying a promo code.");
      return;
    }
    if (total <= 0) {
      setCouponError("Add items to the cart before applying a promo code.");
      return;
    }
    setCouponValidating(true);
    setCouponError(null);
    try {
      const headers = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": csrf(),
      };
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/pos/coupons/validate`, {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          store_id: storeId,
          code: cleanCode,
          subtotal_paise: total,
          customer_id: customer?.id ?? null,
          lines: entries.map((item) => ({
            store_item_id: item.id,
            qty: lines[item.id],
            unit_price_paise: effectivePricePaise(item),
          })),
        }),
      });
      type CouponValidationData = {
        valid?: boolean;
        code?: string;
        discount_paise?: number;
        kind?: string;
        value?: number;
        description?: string;
        message?: string;
      };
      const body = (await res.json().catch(() => ({}))) as CouponValidationData & {
        data?: CouponValidationData;
        error?: { message?: string };
      };
      const data: CouponValidationData = body?.data ?? body;
      if (!res.ok || data?.valid === false) {
        const msg =
          body?.error?.message ||
          body?.message ||
          (typeof data?.message === "string" ? data.message : "") ||
          `Coupon "${cleanCode}" is invalid or expired.`;
        setAppliedCoupon(null);
        setCouponError(msg);
        showNotice(msg, "error");
        return;
      }
      const discountPaise = Math.max(0, Math.round(Number(data?.discount_paise ?? 0)));
      const resolvedCode = String(data?.code || cleanCode).toUpperCase();
      setAppliedCoupon({
        code: resolvedCode,
        discountPaise,
        kind: typeof data?.kind === "string" ? data.kind : undefined,
        value: typeof data?.value === "number" ? data.value : undefined,
        description: typeof data?.description === "string" ? data.description : undefined,
      });
      setPromoCode(resolvedCode);
      setCouponError(null);
      showNotice(`Coupon "${resolvedCode}" applied (-${formatInr(discountPaise)}).`, "ok");
    } catch {
      const msg = "Could not validate promo code. Check your connection and try again.";
      setAppliedCoupon(null);
      setCouponError(msg);
      showNotice(msg, "error");
    } finally {
      setCouponValidating(false);
    }
  }

  const manualDiscountPaise = useMemo(() => {
    const raw = Number(discountRupees || 0);
    if (isNaN(raw) || raw <= 0) return 0;
    if (discountMode === "percent") {
      const pct = Math.min(100, Math.max(0, raw));
      return Math.round((total * pct) / 100);
    }
    return Math.min(total, Math.round(raw * 100));
  }, [discountRupees, discountMode, total]);
  const [posLoyaltyRules, setPosLoyaltyRules] = useState<{
    enabled: boolean;
    posEnabled: boolean;
    redeemPaisePerPoint: number;
    minRedeemPoints: number;
    maxRedeemPercent: number;
    maxRedeemRupeesCap: number;
  }>({
    enabled: true,
    posEnabled: true,
    redeemPaisePerPoint: 100,
    minRedeemPoints: 1,
    maxRedeemPercent: 100,
    maxRedeemRupeesCap: 0,
  });

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    void fetch(`/api/v1/loyalty/overview?store_id=${encodeURIComponent(storeId)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: { program?: Record<string, unknown> } } | null) => {
        if (!active || !body?.data?.program) return;
        const p = body.data.program;
        setPosLoyaltyRules({
          enabled: p.enabled !== false,
          posEnabled: p.posEnabled !== false,
          redeemPaisePerPoint: Math.max(1, Number(p.redeemPaisePerPoint ?? 100)),
          minRedeemPoints: Math.max(1, Number(p.minRedeemPoints ?? 1)),
          maxRedeemPercent: Math.min(100, Math.max(1, Number(p.maxRedeemPercent ?? 100))),
          maxRedeemRupeesCap: Math.max(0, Number(p.maxRedeemRupeesCap ?? 0)),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storeId]);

  const loyaltyCalculation = useMemo(() => {
    const billAfterManual = Math.max(0, total - manualDiscountPaise);
    const available = Math.max(0, customer?.loyalty_points ?? 0);
    if (!customer || !posLoyaltyRules.enabled || !posLoyaltyRules.posEnabled || billAfterManual <= 0 || available <= 0) {
      return { appliedPoints: 0, discountPaise: 0, maxPoints: 0 };
    }
    const pctCapPaise = Math.floor((billAfterManual * posLoyaltyRules.maxRedeemPercent) / 100);
    const rupeeCapPaise = posLoyaltyRules.maxRedeemRupeesCap > 0 ? posLoyaltyRules.maxRedeemRupeesCap * 100 : billAfterManual;
    const maxDiscountPaise = Math.max(0, Math.min(pctCapPaise, rupeeCapPaise, billAfterManual));
    const maxPoints = Math.min(available, Math.floor(maxDiscountPaise / posLoyaltyRules.redeemPaisePerPoint));
    const requested = Math.max(0, Math.floor(Number(loyaltyPoints || 0)));
    const clamped = Math.min(requested, maxPoints);
    if (clamped < posLoyaltyRules.minRedeemPoints) {
      return { appliedPoints: 0, discountPaise: 0, maxPoints };
    }
    return {
      appliedPoints: clamped,
      discountPaise: clamped * posLoyaltyRules.redeemPaisePerPoint,
      maxPoints,
    };
  }, [customer, loyaltyPoints, manualDiscountPaise, posLoyaltyRules, total]);

  const loyaltyDiscountPaise = loyaltyCalculation.discountPaise;
  const promoDiscountPaise = Math.max(0, liveQuote?.promo_discount_paise ?? 0);
  const couponDiscountPaise = appliedCoupon
    ? Math.min(
        appliedCoupon.discountPaise,
        Math.max(0, total - manualDiscountPaise - promoDiscountPaise - loyaltyDiscountPaise),
      )
    : 0;
  const shippingPaise = Math.max(0, Math.round(Number(shippingRupees || 0) * 100));
  const netPayablePaise = Math.max(
    0,
    total - manualDiscountPaise - promoDiscountPaise - loyaltyDiscountPaise - couponDiscountPaise + shippingPaise,
  );
  // Offline GST + Cess + Decision D5 symmetric CGST/SGST + round-off calculator (`CRIT-19`).
  const offlineTaxEstimate = useMemo(() => {
    if (entries.length === 0 || liveQuote) return null;
    const preTaxDiscountTotal = Math.max(0, manualDiscountPaise + promoDiscountPaise + couponDiscountPaise);
    const grossLineAmounts = entries.map((item) => {
      const qty = Math.max(0, Number(lines[item.id] ?? 0));
      return Math.round(effectivePricePaise(item) * qty);
    });
    const grossSum = grossLineAmounts.reduce((sum, amt) => sum + amt, 0);
    const clampedPreTaxDisc = Math.min(preTaxDiscountTotal, grossSum);

    let allocatedDisc = 0;
    const lineDiscounts = grossLineAmounts.map((gross, idx) => {
      if (clampedPreTaxDisc <= 0 || grossSum <= 0) return 0;
      if (idx === grossLineAmounts.length - 1) {
        return Math.max(0, clampedPreTaxDisc - allocatedDisc);
      }
      const share = Math.round((gross * clampedPreTaxDisc) / grossSum);
      allocatedDisc += share;
      return share;
    });

    const buyerGstin = String(customer?.gstin ?? "").trim().toUpperCase();
    const buyerStateCode = /^\d{2}/.test(buyerGstin) ? buyerGstin.slice(0, 2) : "";
    const isInterState =
      buyerStateCode !== "" &&
      offlineTaxConfig.storeStateCode !== "" &&
      buyerStateCode !== offlineTaxConfig.storeStateCode;

    let taxablePaise = 0;
    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;
    let cessPaise = 0;
    let lineRoundOffPaise = 0;
    let goodsTotalPaise = 0;

    const useGlobalRates =
      offlineTaxConfig.taxEnabled &&
      !offlineTaxConfig.isCompositionDealer &&
      offlineTaxConfig.taxScope === "global" &&
      offlineTaxConfig.globalTaxRates.length > 0;
    const storeInclusive = offlineTaxConfig.gstPricingMode !== "exclusive";
    const globalIncRows = useGlobalRates
      ? offlineTaxConfig.globalTaxRates.filter(
          (r) => r.mode === "inclusive" || (r.mode === "inherit" && storeInclusive),
        )
      : [];
    const globalExcRows = useGlobalRates
      ? offlineTaxConfig.globalTaxRates.filter(
          (r) => r.mode === "exclusive" || (r.mode === "inherit" && !storeInclusive),
        )
      : [];
    const sumGlobalBuckets = (rows: OfflineGlobalTaxRate[]) => {
      let cgstBps = 0;
      let sgstBps = 0;
      let igstBps = 0;
      let cessBps = 0;
      let customBps = 0;
      for (const r of rows) {
        const lower = r.name.toLowerCase();
        if (lower.includes("cgst")) cgstBps += r.rate_bps;
        else if (lower.includes("sgst") || lower.includes("utgst")) sgstBps += r.rate_bps;
        else if (lower.includes("igst")) igstBps += r.rate_bps;
        else if (lower.includes("cess")) cessBps += r.rate_bps;
        else customBps += r.rate_bps;
      }
      return {
        cgstBps,
        sgstBps,
        igstBps,
        cessBps,
        customBps,
        gstBps: cgstBps + sgstBps + igstBps + customBps,
      };
    };
    const effectiveOfflinePricingMode: "inclusive" | "exclusive" =
      useGlobalRates && globalExcRows.length > 0 && globalIncRows.length === 0
        ? "exclusive"
        : useGlobalRates && globalIncRows.length > 0 && globalExcRows.length === 0
          ? "inclusive"
          : offlineTaxConfig.gstPricingMode;

    entries.forEach((item, idx) => {
      const lineNet = Math.max(0, grossLineAmounts[idx] - lineDiscounts[idx]);
      if (!offlineTaxConfig.taxEnabled || offlineTaxConfig.isCompositionDealer) {
        taxablePaise += lineNet;
        goodsTotalPaise += lineNet;
        return;
      }

      if (useGlobalRates) {
        let taxable = lineNet;
        let lineCgst = 0;
        let lineSgst = 0;
        let lineIgst = 0;
        let lineCess = 0;
        let lineRo = 0;

        if (globalIncRows.length > 0 && lineNet > 0) {
          const b = sumGlobalBuckets(globalIncRows);
          const totalIncBps = b.gstBps + b.cessBps;
          if (totalIncBps > 0) {
            taxable = Math.round((lineNet * 10000) / (10000 + totalIncBps));
            const cess = Math.min(Math.max(0, lineNet - taxable), Math.round((taxable * b.cessBps) / 10000));
            const rawGst = Math.max(0, lineNet - taxable - cess);
            if (isInterState) {
              lineIgst += rawGst;
            } else if (b.igstBps === 0 && b.cgstBps === b.sgstBps) {
              if (rawGst % 2 !== 0) {
                const half = Math.round(rawGst / 2);
                const symGst = half * 2;
                taxable = Math.max(0, lineNet - symGst - cess);
                lineCgst += half;
                lineSgst += half;
              } else {
                lineCgst += Math.floor(rawGst / 2);
                lineSgst += Math.floor(rawGst / 2);
              }
            } else {
              const totalW = (b.cgstBps + b.sgstBps + b.igstBps + b.customBps) * 2;
              const cPart = totalW > 0 ? Math.round((rawGst * (b.cgstBps * 2 + b.customBps)) / totalW) : 0;
              const sPart = totalW > 0 ? Math.round((rawGst * (b.sgstBps * 2 + b.customBps)) / totalW) : 0;
              const iPart = Math.max(0, rawGst - cPart - sPart);
              lineCgst += cPart;
              lineSgst += sPart;
              lineIgst += iPart;
            }
            lineCess += cess;
          }
        }

        if (globalExcRows.length > 0 && taxable > 0) {
          const b = sumGlobalBuckets(globalExcRows);
          const rawGst = b.gstBps > 0 ? Math.round((taxable * b.gstBps) / 10000) : 0;
          const cess = b.cessBps > 0 ? Math.round((taxable * b.cessBps) / 10000) : 0;
          if (isInterState) {
            lineIgst += rawGst;
          } else if (b.igstBps === 0 && b.cgstBps === b.sgstBps) {
            const half = Math.round(rawGst / 2);
            lineCgst += half;
            lineSgst += half;
            lineRo += rawGst - half * 2;
          } else {
            const customRaw = b.customBps > 0 ? Math.round((taxable * b.customBps) / 10000) : 0;
            const customHalf = Math.floor(customRaw / 2);
            lineCgst += (b.cgstBps > 0 ? Math.round((taxable * b.cgstBps) / 10000) : 0) + customHalf;
            lineSgst += (b.sgstBps > 0 ? Math.round((taxable * b.sgstBps) / 10000) : 0) + (customRaw - customHalf);
            lineIgst += b.igstBps > 0 ? Math.round((taxable * b.igstBps) / 10000) : 0;
          }
          lineCess += cess;
        }

        taxablePaise += taxable;
        cgstPaise += lineCgst;
        sgstPaise += lineSgst;
        igstPaise += lineIgst;
        cessPaise += lineCess;
        lineRoundOffPaise += lineRo;
        goodsTotalPaise += taxable + lineCgst + lineSgst + lineIgst + lineCess + lineRo;
        return;
      }

      const meta = itemTaxMeta[item.id];
      const gstBps = meta?.gst_bps != null ? meta.gst_bps : offlineTaxConfig.defaultGstBps;
      const cessBps = meta?.cess_bps ?? 0;

      if (offlineTaxConfig.gstPricingMode === "exclusive") {
        const taxable = lineNet;
        const rawGst = Math.round((taxable * gstBps) / 10000);
        const cess = Math.round((taxable * cessBps) / 10000);
        let cgst = 0;
        let sgst = 0;
        let igst = 0;
        let ro = 0;
        if (isInterState) {
          igst = rawGst;
        } else {
          // Decision D5 symmetric intra-state rounding: cgst === sgst, ±1p absorbed in round_off_paise.
          const half = Math.round(rawGst / 2);
          cgst = half;
          sgst = half;
          ro = rawGst - (cgst + sgst);
        }
        taxablePaise += taxable;
        cgstPaise += cgst;
        sgstPaise += sgst;
        igstPaise += igst;
        cessPaise += cess;
        lineRoundOffPaise += ro;
        goodsTotalPaise += taxable + cgst + sgst + igst + cess + ro;
      } else {
        const totalBps = gstBps + cessBps;
        let taxable = totalBps > 0 ? Math.round((lineNet * 10000) / (10000 + totalBps)) : lineNet;
        const cess = Math.min(Math.max(0, lineNet - taxable), Math.round((taxable * cessBps) / 10000));
        const rawGst = Math.max(0, lineNet - taxable - cess);
        let cgst = 0;
        let sgst = 0;
        let igst = 0;
        if (isInterState) {
          igst = rawGst;
        } else if (rawGst % 2 !== 0) {
          const half = Math.round(rawGst / 2);
          const symGst = half * 2;
          taxable = Math.max(0, lineNet - symGst - cess);
          cgst = half;
          sgst = half;
        } else {
          cgst = Math.floor(rawGst / 2);
          sgst = cgst;
        }
        taxablePaise += taxable;
        cgstPaise += cgst;
        sgstPaise += sgst;
        igstPaise += igst;
        cessPaise += cess;
        goodsTotalPaise += lineNet;
      }
    });

    const preRoundTotal = Math.max(0, goodsTotalPaise + shippingPaise - loyaltyDiscountPaise);
    let finalTotal = preRoundTotal;
    let totalRoundOff = lineRoundOffPaise;
    if (offlineTaxConfig.roundToRupee && preRoundTotal > 0) {
      const rounded = Math.round(preRoundTotal / 100) * 100;
      totalRoundOff += rounded - preRoundTotal;
      finalTotal = rounded;
    }

    return {
      gst_pricing_mode: effectiveOfflinePricingMode,
      taxable_paise: taxablePaise,
      cgst_paise: cgstPaise,
      sgst_paise: sgstPaise,
      igst_paise: igstPaise,
      cess_paise: cessPaise,
      round_off_paise: totalRoundOff,
      total_paise: finalTotal,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    entries,
    lines,
    linePrices,
    activePriceListId,
    priceListItems,
    liveQuote,
    manualDiscountPaise,
    promoDiscountPaise,
    couponDiscountPaise,
    loyaltyDiscountPaise,
    shippingPaise,
    customer,
    offlineTaxConfig,
    itemTaxMeta,
  ]);
  const isExclusiveGst = liveQuote
    ? liveQuote.gst_pricing_mode === "exclusive"
    : (offlineTaxEstimate?.gst_pricing_mode ?? offlineTaxConfig.gstPricingMode) === "exclusive";
  const quoteCgstPaise = Math.max(0, liveQuote?.cgst_paise ?? offlineTaxEstimate?.cgst_paise ?? 0);
  const quoteSgstPaise = Math.max(0, liveQuote?.sgst_paise ?? offlineTaxEstimate?.sgst_paise ?? 0);
  const quoteIgstPaise = Math.max(0, liveQuote?.igst_paise ?? offlineTaxEstimate?.igst_paise ?? 0);
  const quoteCessPaise = Math.max(0, liveQuote?.cess_paise ?? offlineTaxEstimate?.cess_paise ?? 0);
  const quoteTaxTotalPaise = quoteCgstPaise + quoteSgstPaise + quoteIgstPaise + quoteCessPaise;
  const quoteRoundOffPaise = liveQuote
    ? (liveQuote.round_off_paise ?? 0)
    : (offlineTaxEstimate?.round_off_paise ?? 0);
  const totalDuePaise =
    entries.length > 0 && liveQuote && typeof liveQuote.total_paise === "number"
      ? Math.max(0, liveQuote.total_paise)
      : offlineTaxEstimate
        ? Math.max(0, offlineTaxEstimate.total_paise)
        : netPayablePaise;

  // Auto-Applied BOGO / Slab / Happy-Hour Promotions Quote (POST /api/v1/stores/{storeId}/pos/quote)
  const quoteLinesFingerprint = useMemo(
    () =>
      entries
        .map((item) => `${item.id}:${lines[item.id] ?? 0}:${effectivePricePaise(item)}`)
        .join("|"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, lines, linePrices, activePriceListId, priceListItems],
  );

  useEffect(() => {
    if (!storeId || !isOnline || entries.length === 0) {
      setLiveQuote(null);
      setQuoteLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuoteLoading(true);
      try {
        const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/pos/quote`, {
          method: "POST",
          credentials: "include",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({
            lines: entries.map((item) => ({
              store_item_id: item.id,
              qty: lines[item.id],
              unit_price_paise: effectivePricePaise(item),
            })),
            customer_id: customer?.id ?? null,
            discount_paise: manualDiscountPaise,
            coupon_code: appliedCoupon?.code ?? null,
            loyalty_points: customer && loyaltyCalculation.appliedPoints > 0 ? loyaltyCalculation.appliedPoints : 0,
            shipping_paise: shippingPaise,
          }),
        });
        if (!res.ok) return;
        const body = (await res.json().catch(() => null)) as { data?: PosQuoteData } | null;
        if (body?.data && !controller.signal.aborted) {
          setLiveQuote(body.data);
        }
      } catch {
        // Ignore aborts / offline transitions
      } finally {
        if (!controller.signal.aborted) setQuoteLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    storeId,
    isOnline,
    quoteLinesFingerprint,
    customer?.id,
    manualDiscountPaise,
    appliedCoupon?.code,
    loyaltyCalculation.appliedPoints,
    shippingPaise,
  ]);

  const posTempOrderRef = useMemo(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `ORD-${y}${m}${day}${rand}`;
  }, [panel]);

  const gatewayOn = (name: string) => activeGateways.some((g) => g.toLowerCase() === name);
  const hasDynamicQr = ["phonepe", "paytm", "razorpay", "stripe"].some((name) => gatewayOn(name));
  const hasManualUpi = gatewayOn("upi_qr");

  // UPI QR Countdown timer
  useEffect(() => {
    if (!upiQrModalOpen) {
      setQrTimerSeconds(300);
      return;
    }
    const timer = setInterval(() => {
      setQrTimerSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [upiQrModalOpen]);

  // Thermal QR Slip Print function
  const printPosUpiQrSlip = () => {
    const rawQrUrl = String(posUpiQrUrl || "").trim();
    const safeQrUrl =
      rawQrUrl.startsWith("data:image/") || rawQrUrl.startsWith("https://")
        ? rawQrUrl
        : "";
    if (!safeQrUrl) return;
    const w = window.open("", "_blank", "width=320,height=480");
    if (!w) return;
    const totalStr = (totalDuePaise / 100).toFixed(2);
    const vpaStr = storeUpiVpa || "";
    const nameStr = storePayeeName || storeName || "Store";
    w.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>UPI QR Slip</title>
          <style>
            body { font-family: monospace; text-align: center; margin: 0; padding: 12px; font-size: 12px; }
            .store { font-weight: bold; font-size: 15px; margin-bottom: 4px; }
            .amount { font-size: 20px; font-weight: bold; margin: 8px 0; }
            .qr { width: 180px; height: 180px; margin: 6px auto; display: block; }
            .vpa { font-weight: bold; word-break: break-all; margin-top: 6px; }
            .footer { font-size: 10px; color: #555; margin-top: 10px; border-top: 1px dashed #999; padding-top: 6px; }
          </style>
        </head>
        <body>
          <div class="store">${escHtml(nameStr)}</div>
          <div>SCAN TO PAY VIA UPI</div>
          <div class="amount">₹${escHtml(totalStr)}</div>
          <img class="qr" src="${escHtml(safeQrUrl)}" alt="UPI Payment QR Code" />
          <div class="vpa">UPI ID: ${escHtml(vpaStr)}</div>
          <div class="footer">Scan with GPay, PhonePe, Paytm, BHIM</div>
          <script>
            window.onload = function() {
              window.print();
              setTimeout(function() { window.close(); }, 500);
            };
          </script>
        </body>
      </html>
    `);
    w.document.close();
  };

  // Generate PhonePe Mercury DQR or Local fallback
  useEffect(() => {
    if (!upiQrModalOpen || totalDuePaise <= 0 || !storeId) return;

    let cancelled = false;
    setQrGenerating(true);
    setUpiQrError(null);
    setAutoCaptureSuccess(false);

    // Call server to generate official gateway Dynamic QR (PhonePe Mercury DQR)
    const qrParams = new URLSearchParams({
      amount_paise: String(Math.round(totalDuePaise)),
      order_ref: posTempOrderRef,
    });
    fetch(`/api/v1/stores/${storeId}/receipt?${qrParams.toString()}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        return { ok: res.ok, body };
      })
      .then(async ({ ok, body }) => {
        if (cancelled) return;
        const d = body?.data;
        if (ok && d?.qr_string && d?.success !== false) {
          if (typeof d.vpa === "string" && d.vpa.includes("@")) setStoreUpiVpa(d.vpa);
          if (d.payee_name) setStorePayeeName(d.payee_name);
          if (d.provider) setPosQrProvider(d.provider);
          if (d.transaction_id) setActivePosTxnId(d.transaction_id);

          const url = await QRCode.toDataURL(d.qr_string, {
            width: 320,
            margin: 1,
            errorCorrectionLevel: "L",
            color: { dark: "#0f172a", light: "#ffffff" },
          });
          if (!cancelled) setPosUpiQrUrl(url);
        } else if (!cancelled) {
          setPosUpiQrUrl(null);
          setUpiQrError(
            d?.error ||
              (Array.isArray(d?.active_payment_gateways)
                ? "This server is still serving the previous POS build. Deploy the latest backend, then open the QR again."
                : "") ||
              body?.error?.message ||
              body?.message ||
              (!ok ? "The POS could not ask PhonePe for a QR. Stay signed in and try again." : "PhonePe did not return a QR. Check the Merchant ID, salt key, salt index, and Provider ID, then turn PhonePe on in Live mode."),
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setPosUpiQrUrl(null);
        setUpiQrError("Could not reach the payment service. Check that PhonePe is turned on and try again.");
      })
      .finally(() => {
        if (!cancelled) setQrGenerating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [upiQrModalOpen, totalDuePaise, storeId, posTempOrderRef]);

  // Dynamic QR auto-status polling (visibility-aware with exponential backoff)
  useSmartPoll(
    async (signal) => {
      if (!activePosTxnId || !storeId) return;
      const statusParams = new URLSearchParams({
        transaction_id: activePosTxnId,
        provider: posQrProvider || "phonepe",
      });
      const res = await fetch(`/api/v1/stores/${storeId}/receipt?${statusParams.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });
      if (!res.ok) return false;
      const body = await res.json().catch(() => null);
      if (body?.data?.paid === true) {
        setAutoCaptureSuccess(true);
        if (settings.tapSound) playPosSound("chime", settings.soundVolume);
        showNotice("Payment confirmed. Completing the sale...", "ok");
        setTimeout(async () => {
          setPayMethod("upi");
          setUpiQrModalOpen(false);
          await pay();
        }, 1000);
      }
      return true;
    },
    3000,
    {
      enabled: Boolean(upiQrModalOpen && activePosTxnId && storeId && !autoCaptureSuccess),
      immediate: false,
    },
  );

  useEffect(() => {
    try {
      const cfdItems = Object.entries(lines).map(([id, qty]) => {
        const item = catalog.find((row) => row.id === id);
        const unitPricePaise = item?.paise ?? 0;
        return {
          id,
          name: item?.name ?? "Item",
          sku: item?.sku ?? "",
          unitPricePaise,
          qty,
          lineTotalPaise: Math.round(unitPricePaise * qty),
        };
      });

      const cfdPayload = {
        storeName: storeName || brandConfig.app_name,
        storeTagline: "Counter Checkout Terminal",
        customerName: customer?.name ?? null,
        items: cfdItems,
        subtotalPaise: total,
        taxPaise: 0,
        discountPaise: manualDiscountPaise + promoDiscountPaise + loyaltyDiscountPaise + couponDiscountPaise,
        totalPaise: totalDuePaise,
        status: panel === "pay" ? "payment" : cfdItems.length > 0 ? "scanning" : "idle",
        invoiceNumber: lastSaleId ? `INV-${lastSaleId.slice(-4).toUpperCase()}` : undefined,
      };

      if (typeof window !== "undefined") {
        window.localStorage.setItem("selfx_pos_cfd_state", JSON.stringify(cfdPayload));
        if ("BroadcastChannel" in window) {
          const ch = new BroadcastChannel("selfx_pos_cfd");
          ch.postMessage(cfdPayload);
          ch.close();
        }
      }
    } catch {
      // ignore
    }
  }, [lines, catalog, total, manualDiscountPaise, loyaltyDiscountPaise, couponDiscountPaise, totalDuePaise, panel, storeName, customer, lastSaleId]);

  function resolveProductImage(item: Item): string | null {
    return item.image || null;
  }

  function toggleFullscreen() {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen().catch(() => {});
    } else {
      void document.exitFullscreen().catch(() => {});
    }
  }

  const isDark = settings.themeMode === "dark";
  const themeContainerClass = isDark ? "bg-[#0b0f19] text-slate-100" : "bg-[#f4f6fa] text-[#1e293b]";

  return (
    <div className={`flex h-screen flex-col overflow-hidden select-none transition-colors duration-200 ${themeContainerClass}`} data-pos-theme={settings.themeMode}>
      <style>{`
        [data-pos-theme="dark"] .pos-panel {
          background-color: #111827;
          color: #e2e8f0;
          border-color: #1e293b;
        }
        [data-pos-theme="dark"] .pos-panel .bg-white,
        [data-pos-theme="dark"] .pos-panel .bg-\\[\\#f8fafc\\],
        [data-pos-theme="dark"] .pos-panel .bg-\\[\\#fafbfe\\],
        [data-pos-theme="dark"] .pos-icon-btn {
          background-color: #1e293b;
          color: #e2e8f0;
          border-color: #334155;
        }
        [data-pos-theme="dark"] .pos-panel .text-slate-900,
        [data-pos-theme="dark"] .pos-panel .text-slate-800,
        [data-pos-theme="dark"] .pos-panel .text-slate-700,
        [data-pos-theme="dark"] .pos-icon-btn {
          color: #e2e8f0;
        }
        [data-pos-theme="dark"] .pos-panel .text-slate-600,
        [data-pos-theme="dark"] .pos-panel .text-slate-500,
        [data-pos-theme="dark"] .pos-panel .text-slate-400,
        [data-pos-theme="dark"] .pos-panel .placeholder\\:text-slate-400::placeholder {
          color: #94a3b8;
        }
        [data-pos-theme="dark"] .pos-panel .border-\\[\\#e2e8f0\\],
        [data-pos-theme="dark"] .pos-panel .border-\\[\\#e5e8f0\\],
        [data-pos-theme="dark"] .pos-panel .border-\\[\\#eef0f5\\],
        [data-pos-theme="dark"] .pos-panel .border-\\[\\#f1f3f9\\],
        [data-pos-theme="dark"] .pos-panel .border-slate-100,
        [data-pos-theme="dark"] .pos-panel .border-slate-200,
        [data-pos-theme="dark"] .pos-panel .divide-\\[\\#f1f3f9\\] > :not([hidden]) ~ :not([hidden]) {
          border-color: #334155;
        }
        [data-pos-theme="dark"] .pos-panel .bg-\\[\\#ede9fe\\] {
          background-color: #312e81;
          color: #c7d2fe;
        }
        [data-pos-theme="dark"] .pos-icon-btn:hover {
          border-color: #818cf8;
          color: #e0e7ff;
        }
      `}</style>
      {/* =====================================================================
          TOP POS HEADER BAR (Matches Image 1)
         ===================================================================== */}
      <header className={`relative z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b px-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors ${
        isDark ? "border-slate-800 bg-[#0f172a] text-slate-100" : "border-[#e5e8f0] bg-white text-slate-800"
      }`}>
        {/* Left Controls: Brand Logo + Register Status + Warehouse + Categories + Brands */}
        <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto">
          {((isDark && storeDarkLogoUrl) || storeLogoUrl) ? (
            <a
              href="/"
              aria-label="Home"
              title={storeName || "Store Home"}
              className="flex shrink-0 items-center gap-2 rounded-xl pr-1 transition hover:opacity-90"
            >
              <img
                src={(isDark && storeDarkLogoUrl ? storeDarkLogoUrl : storeLogoUrl) || storeDarkLogoUrl}
                alt={storeName || "Store Logo"}
                style={{ maxWidth: `${Math.max(24, Math.min(140, logoWidthPx || 40))}px` }}
                className="h-9 w-auto rounded-lg object-contain"
              />
              {showStoreNameWithLogo ? (
                <span className={`hidden sm:inline max-w-[110px] truncate text-xs font-bold ${isDark ? "text-white" : "text-slate-800"}`}>
                  {storeName}
                </span>
              ) : null}
            </a>
          ) : (
            <a
              href="/"
              aria-label="Home"
              className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-gradient-to-br from-[#6366f1] to-[#7c3aed] text-sm font-semibold text-white shadow-sm transition hover:opacity-95"
            >
              {(storeName || "S").slice(0, 1).toUpperCase()}
            </a>
          )}

          <div className="flex items-center gap-2 pr-1">
            <button
              type="button"
              onClick={() => void openShiftModal()}
              title="Cash Register & Shift Management"
              aria-label="Cash Register and Shift"
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold tracking-wide transition cursor-pointer ${
                shiftOpen
                  ? "border border-emerald-200 bg-[#ecfdf5] text-[#059669]"
                  : "border border-rose-200 bg-[#fff1f2] text-[#e11d48]"
              }`}
            >
              <span className={`size-1.5 rounded-full ${shiftOpen ? "bg-[#059669]" : "bg-[#e11d48]"}`} />
              {shiftOpen ? "OPEN" : "CLOSED"}
            </button>
          </div>

          {/* Branch Selection Drawer Trigger (Matches Categories & Brands Drawer) */}
          <button
            type="button"
            onClick={() => setPickerDrawer("branch")}
            aria-label="Choose Branch"
            className="inline-flex h-10 items-center gap-2.5 rounded-full border border-[#bae6fd] bg-[#f0f9ff] pl-1.5 pr-3.5 transition hover:border-[#0284c7] hover:bg-[#e0f2fe] text-left cursor-pointer"
          >
            <span className="grid size-7 place-items-center rounded-full bg-[#0284c7] text-white shadow-2xs">
              <Store size={14} />
            </span>
            <div className="leading-tight">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-[#0369a1]">Branch</p>
              <p className="flex items-center gap-1 text-[12px] font-semibold text-slate-800">
                <span className="max-w-[130px] truncate">{storeName || "Main Branch"}</span>
                <ChevronDown size={12} className="text-slate-400" />
              </p>
            </div>
          </button>

          {/* Popular Items Quick Filter Pill */}
          {showPopularInPos && catalog.some((i) => i.isPopular) ? (
            <button
              type="button"
              onClick={() => {
                setPopularOnly((v) => !v);
                setPage(1);
              }}
              className={`inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition cursor-pointer ${
                popularOnly
                  ? "border-emerald-500 bg-emerald-600 text-white shadow-xs"
                  : isDark
                    ? "border-slate-700 bg-[#1e293b] text-emerald-300 hover:border-emerald-400"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              }`}
            >
              <Flame size={14} />
              <span>Popular</span>
            </button>
          ) : null}

          {/* All Categories Drawer Trigger (Image 5) */}
          {settings.showCategories ? (
            <button
              type="button"
              onClick={() => setPickerDrawer("category")}
              aria-label="Choose Category"
              className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[12.5px] font-semibold transition ${
                category !== "all"
                  ? "border-[#6D28D9]/40 bg-[#F1EAFE] text-[#5B21B6] dark:bg-violet-950/60 dark:text-violet-200"
                  : isDark
                    ? "border-slate-700 bg-[#1e293b] text-slate-100 hover:border-indigo-400"
                    : "border-[#e2e8f0] bg-[#f8fafc] text-slate-700 hover:border-indigo-300 hover:bg-white"
              }`}
            >
              <Folder size={14} className="text-[#6D28D9]" />
              <span className="max-w-[130px] truncate">{category === "all" ? "All Categories" : category}</span>
              <ChevronDown size={13} className="text-slate-400" />
            </button>
          ) : null}

          {/* All Brands Drawer Trigger (Image 5) */}
          {settings.showBrands ? (
            <button
              type="button"
              onClick={() => setPickerDrawer("brand")}
              aria-label="Choose Brand"
              className={`inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-[12.5px] font-semibold transition ${
                brand !== "all"
                  ? "border-[#6D28D9]/40 bg-[#F1EAFE] text-[#5B21B6] dark:bg-violet-950/60 dark:text-violet-200"
                  : isDark
                    ? "border-slate-700 bg-[#1e293b] text-slate-100 hover:border-indigo-400"
                    : "border-[#e2e8f0] bg-[#f8fafc] text-slate-700 hover:border-indigo-300 hover:bg-white"
              }`}
            >
              <Tag size={14} className="text-[#6D28D9]" />
              <span className="max-w-[130px] truncate">{brand === "all" ? "All Brands" : brand}</span>
              <ChevronDown size={13} className="text-slate-400" />
            </button>
          ) : null}
        </div>

        {/* Right Controls: Sync Status Popover (Images 2 & 3) + Orders + Customer + Action Buttons */}
        <div className="flex shrink-0 items-center gap-1.5">
          <PosSyncStatusPopover
            online={isOnline}
            pendingCount={pendingSyncCount}
            rejectedCount={rejectedSyncCount}
            syncing={syncingOutbox}
            onSyncNow={() => void sendParked()}
            onOpen={() => void refreshOfflineSyncStatus()}
          />

          <button
            type="button"
            onClick={() => {
              void loadPosOrders({ quiet: true });
              setPosOrdersTab("orders");
              setPanel("pos-orders");
            }}
            title="Orders"
            aria-label="Orders"
            className="pos-icon-btn relative inline-flex h-9 items-center gap-2 rounded-full border border-[#e2e8f0] bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:text-indigo-700 cursor-pointer"
          >
            <Ticket size={15} className="text-slate-600" />
            <span className="font-semibold text-slate-800">Orders</span>
            {activePosOrdersCount > 0 ? (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white shadow-xs tabular-nums">
                {activePosOrdersCount > 99 ? "99+" : activePosOrdersCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => void openCustomers()}
            title="Add or Switch Customer"
            aria-label="Add Customer"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-[#6366f1]"
          >
            <UserPlus size={15} />
          </button>

          <button
            type="button"
            onClick={() => setPanel("return")}
            title="Return / Credit Note"
            aria-label="Return an item"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1]"
          >
            <Undo2 size={15} />
          </button>

          <button
            type="button"
            onClick={() => setPanel("settings")}
            title="POS Settings"
            aria-label="POS settings"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1]"
          >
            <Settings size={15} />
          </button>

          <button
            type="button"
            onClick={() => updateSettings({ themeMode: isDark ? "light" : "dark" })}
            title={isDark ? "Switch to Light Theme (Default)" : "Switch to Dark Theme"}
            aria-label="Toggle POS dark theme"
            className={`grid size-9 place-items-center rounded-[10px] border transition cursor-pointer ${
              isDark
                ? "border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                : "border-[#e2e8f0] bg-white text-slate-600 hover:border-indigo-300 hover:text-[#6366f1]"
            }`}
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            type="button"
            onClick={() => {
              updateSettings({ tapSound: !settings.tapSound });
              if (!settings.tapSound) playPosSound(settings.soundTone, settings.soundVolume);
            }}
            title={settings.tapSound ? "Sound on tap: ON" : "Sound on tap: OFF"}
            aria-label="Toggle tap sound"
            className={`grid size-9 place-items-center rounded-[10px] border transition ${
              settings.tapSound
                ? "border-indigo-200 bg-indigo-50 text-[#6366f1]"
                : "border-[#e2e8f0] bg-white text-slate-400"
            }`}
          >
            <Volume2 size={15} />
          </button>

          <button
            type="button"
            onClick={() => setReportsModalOpen(true)}
            title="POS Print Reports"
            aria-label="POS Reports"
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#e2e8f0] bg-white px-3 text-xs font-semibold text-slate-700 transition hover:border-accent hover:text-accent cursor-pointer dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <BarChart3 size={14} />
            <span>Reports</span>
          </button>

          <button
            type="button"
            onClick={() => void openToday()}
            title="Today's Sales Summary"
            aria-label="Today's sales"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1]"
          >
            <Monitor size={15} />
          </button>

          {/* Live Weighing Scale Trigger & Weight Pill */}
          {scaleConfig.enabled ? (
            <button
              type="button"
              onClick={() => setScaleModalOpen(true)}
              title={isScaleConnected ? `Scale Active: ${liveWeightKg.toFixed(3)} kg` : "Open Weighing Station & Scale Connection"}
              aria-label="Weighing Scale"
              className={`flex h-9 items-center gap-1.5 rounded-[10px] border px-2.5 text-xs font-semibold transition cursor-pointer ${
                isScaleConnected
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-400"
                  : "border-[#e2e8f0] bg-white text-slate-600 hover:border-indigo-300 hover:text-[#6366f1]"
              }`}
            >
              <Scale size={15} className={isScaleConnected ? "text-emerald-600" : "text-slate-500"} />
              <span>{isScaleConnected ? `${liveWeightKg.toFixed(3)} kg` : "Weigh"}</span>
            </button>
          ) : null}

          {/* Cash Drawer Manual Kick */}
          <button
            type="button"
            onClick={kickCashDrawer}
            title="Kick Open Cash Drawer (ESC/POS pin 2)"
            aria-label="Kick Cash Drawer"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1] cursor-pointer"
          >
            <Wallet size={15} />
          </button>

          <a
            href="/printer-setup"
            title="Printer & Receipt Setup"
            aria-label="Printer Setup"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1]"
          >
            <Printer size={15} />
          </a>

          <a
            href="/customer-display"
            target="_blank"
            rel="noreferrer"
            title="Open Dual-Screen Customer Facing Display"
            aria-label="Customer Display"
            className="grid size-9 place-items-center rounded-[10px] border border-indigo-200 bg-indigo-50/70 text-[#6366f1] transition hover:bg-indigo-100"
          >
            <ScreenShare size={15} />
          </a>

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen"
            aria-label="Fullscreen"
            className="grid size-9 place-items-center rounded-[10px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 transition hover:border-indigo-300 hover:text-[#6366f1]"
          >
            <Maximize2 size={15} />
          </button>

        </div>
      </header>

      {/* =====================================================================
          MOBILE / PORTRAIT TABLET TAB SWITCHER (< 1024px)
         ===================================================================== */}
      <div
        className={`sticky top-0 z-20 flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2 lg:hidden ${
          isDark ? "border-slate-800 bg-[#0f172a]" : "border-[#e5e8f0] bg-white"
        }`}
      >
        <div
          className={`grid flex-1 grid-cols-2 gap-1 rounded-[10px] p-1 ${
            isDark ? "bg-slate-800/90" : "bg-[#f1f5f9]"
          }`}
        >
          <button
            type="button"
            onClick={() => setMobilePane("catalog")}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-semibold transition cursor-pointer ${
              mobilePane === "catalog"
                ? isDark
                  ? "bg-[#1e293b] text-white shadow-xs ring-1 ring-slate-700"
                  : "bg-white text-slate-900 shadow-xs"
                : isDark
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ShoppingBag size={14} />
            <span>Catalog</span>
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("cart")}
            className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-semibold transition cursor-pointer ${
              mobilePane === "cart"
                ? isDark
                  ? "bg-[#1e293b] text-white shadow-xs ring-1 ring-slate-700"
                  : "bg-white text-slate-900 shadow-xs"
                : isDark
                  ? "text-slate-400 hover:text-slate-200"
                  : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ShoppingCart size={14} />
            <span>Cart ({Number.isInteger(count) ? count : count.toFixed(2)})</span>
            {totalDuePaise > 0 ? (
              <span className="num ml-0.5 rounded-full bg-[#6366f1]/15 px-1.5 py-0.5 text-[11px] font-bold text-[#6366f1] dark:text-indigo-300">
                {formatInr(totalDuePaise)}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* =====================================================================
          MAIN SPLIT WORKSPACE (Catalog & Cart)
         ===================================================================== */}
      <div
        className={`grid min-h-0 flex-1 grid-cols-1 ${
          settings.cartPosition === "left"
            ? "lg:grid-cols-[440px_1fr] xl:grid-cols-[480px_1fr]"
            : "lg:grid-cols-[1fr_440px] xl:grid-cols-[1fr_480px]"
        }`}
      >
        {/* CART PANEL */}
        <section
          className={`pos-panel min-h-0 flex-col bg-white ${
            mobilePane === "cart" ? "flex" : "hidden lg:flex"
          } ${
            settings.cartPosition === "left"
              ? "order-1 border-r border-[#e5e8f0]"
              : "order-2 border-l border-[#e5e8f0]"
          }`}
        >
          {/* Cart Header */}
          <div className="flex items-center justify-between border-b border-[#f1f3f9] px-5 py-3.5">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-[12px] bg-[#ede9fe] text-[#6366f1]">
                <ShoppingCart size={18} />
              </span>
              <div>
                <h1 className="text-[14px] font-semibold text-slate-800">Current Cart</h1>
                <p className="text-[12px] text-slate-400">
                  {count} {count === 1 ? "item" : "items"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total</p>
                <p className="num text-[16px] font-semibold text-slate-900">{formatInr(totalDuePaise)}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetCartState();
                  setReceipt(null);
                }}
                title="Clear Cart"
                aria-label="Clear Cart"
                className="grid size-9 place-items-center rounded-[10px] border border-[#e5e8f0] bg-[#f8fafc] text-slate-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>

          {/* Live Multi-Tier Price List Selector (Channel & B2B/Bulk — NO VIP/Loyalty Tiers) */}
          {priceLists.length > 0 ? (
            <div className="flex items-center justify-between gap-2 border-b border-[#f1f3f9] bg-[#f8fafc]/80 px-5 py-2 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <Tag size={12} className="text-[#6D28D9] dark:text-indigo-400" />
                <span>Price List</span>
                {autoSwitchedPriceList && customer ? (
                  <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                    Customer Rate Card
                  </span>
                ) : null}
              </div>
              <select
                aria-label="Active POS Price List"
                value={activePriceListId}
                onChange={(e) => {
                  setActivePriceListId(e.target.value);
                  setAutoSwitchedPriceList(false);
                }}
                className="h-7 max-w-[230px] cursor-pointer rounded-lg border border-slate-200 bg-white px-2 text-[11.5px] font-semibold text-slate-800 outline-none focus:border-[#6D28D9] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="">Standard Retail (Base)</option>
                {priceLists.map((pl) => {
                  const chLabel =
                    pl.channel === "wholesale"
                      ? "Wholesale / Bulk"
                      : pl.channel === "b2b"
                        ? "B2B Rate Card"
                        : pl.channel === "online"
                          ? "Online Store"
                          : pl.channel === "pos"
                            ? "Retail Counter"
                            : "All Channels";
                  return (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} ({chLabel})
                    </option>
                  );
                })}
              </select>
            </div>
          ) : null}

          {/* Cart Items Scrollable Area */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5">
            {entries.length === 0 ? (
              <div className="grid h-full place-items-center text-center">
                <div className="py-10">
                  <ShoppingCart className="mx-auto mb-3 text-[#cbd5e1]" size={42} strokeWidth={1.5} />
                  <p className="text-[14px] font-semibold text-slate-600">No items added</p>
                  <p className="mt-1 text-[12px] text-slate-400">Select products from the right panel</p>
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[#f1f3f9]">
                {entries.map((item) => {
                  const imgUrl = resolveProductImage(item);
                  const qty = lines[item.id] ?? 0;
                  const activeTier = !linePrices[item.id] ? resolvePriceListTier(item.id, qty) : null;
                  const activeBatches = (item.batches ?? []).filter(
                    (b) => (b.status ?? "active") === "active" && b.qty_remaining > 0,
                  );
                  const selectedBatch = getSelectedBatch(item);
                  const isBatchAuto = !lineBatches[item.id];
                  const matchingFree = (liveQuote?.free_items ?? []).find((fi) => fi.store_item_id === item.id);
                  return (
                    <li key={item.id} className="flex items-start gap-3 py-3">
                      {imgUrl ? (
                        <img src={imgUrl} alt="" className="size-12 shrink-0 rounded-[10px] border border-slate-100 object-cover" />
                      ) : (
                        <span className="grid size-12 shrink-0 place-items-center rounded-[10px] bg-[#f5f3ff] text-xs font-semibold text-[#6366f1]">
                          {item.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-[13.5px] font-semibold text-slate-800">{item.name}</p>
                          {matchingFree ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                              <Sparkles size={9} />
                              FREE &times;{matchingFree.qty}
                            </span>
                          ) : null}
                        </div>
                        <p className="num text-[11px] text-slate-400">SKU &middot; {item.sku}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="num text-[12px] font-semibold text-[#6D28D9]">
                            &times; {formatInr(effectivePricePaise(item))}
                          </span>
                          {activeTier && activePriceList ? (
                            <span className="inline-flex items-center rounded-md bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:bg-violet-950/60 dark:text-violet-300">
                              {activePriceList.name}
                              {activeTier.min_qty > 1 ? ` · ${activeTier.min_qty}+` : ""}
                            </span>
                          ) : null}
                          {(item.mrpPaise || item.minPricePaise) && !activePriceList ? (
                            <select
                              aria-label={`Price tier for ${item.name}`}
                              value={linePrices[item.id]?.label ?? "Standard Price"}
                              onChange={(e) => {
                                const tiers = [
                                  { label: "Standard Price", paise: item.paise },
                                  ...(item.mrpPaise && item.mrpPaise > 0 && item.mrpPaise !== item.paise
                                    ? [{ label: "MRP", paise: item.mrpPaise }]
                                    : []),
                                  ...(item.minPricePaise && item.minPricePaise > 0
                                    ? [{ label: "Min Price", paise: item.minPricePaise }]
                                    : []),
                                ];
                                const picked = tiers.find((t) => t.label === e.target.value) ?? tiers[0];
                                if (picked.label === "Standard Price") {
                                  setLinePrices((prev) => {
                                    const next = { ...prev };
                                    delete next[item.id];
                                    return next;
                                  });
                                } else {
                                  setLinePrices((prev) => ({
                                    ...prev,
                                    [item.id]: { paise: picked.paise, label: picked.label },
                                  }));
                                }
                              }}
                              className="h-6 rounded-md border border-slate-200 bg-white px-1.5 text-[10.5px] font-medium text-slate-700 outline-none transition focus:border-[#6D28D9] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            >
                              <option value="Standard Price">Standard</option>
                              {item.mrpPaise && item.mrpPaise > 0 && item.mrpPaise !== item.paise ? (
                                <option value="MRP">MRP ({formatInr(item.mrpPaise)})</option>
                              ) : null}
                              {item.minPricePaise && item.minPricePaise > 0 ? (
                                <option value="Min Price">Min ({formatInr(item.minPricePaise)})</option>
                              ) : null}
                            </select>
                          ) : null}

                          {/* Cashier Optional Batch Picker (Auto-FEFO default + 1-tap override) */}
                          {activeBatches.length > 0 && selectedBatch ? (
                            openBatchPickerId === item.id ? (
                              <select
                                aria-label={`Select batch for ${item.name}`}
                                autoFocus
                                value={lineBatches[item.id] ?? ""}
                                onBlur={() => setOpenBatchPickerId(null)}
                                onChange={(e) => {
                                  const nextBatchId = e.target.value;
                                  setLineBatches((prev) => {
                                    if (!nextBatchId) {
                                      const copy = { ...prev };
                                      delete copy[item.id];
                                      return copy;
                                    }
                                    return { ...prev, [item.id]: nextBatchId };
                                  });
                                  setOpenBatchPickerId(null);
                                }}
                                className="h-6 max-w-[215px] cursor-pointer rounded-md border border-indigo-300 bg-indigo-50/70 px-1.5 text-[10.5px] font-semibold text-indigo-800 outline-none dark:border-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-200"
                              >
                                <option value="">
                                  Auto FEFO ({activeBatches[0].batch_number}
                                  {activeBatches[0].expiry_date ? ` · Exp ${activeBatches[0].expiry_date.slice(0, 10)}` : ""})
                                </option>
                                {activeBatches.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.batch_number}
                                    {b.expiry_date ? ` · Exp ${b.expiry_date.slice(0, 10)}` : ""}
                                    {` · ${b.qty_remaining} left`}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setOpenBatchPickerId(item.id)}
                                title={
                                  activeBatches.length > 1
                                    ? "Tap to switch batch (Auto-FEFO selected by default)"
                                    : "Active FEFO batch"
                                }
                                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                                  isBatchAuto
                                    ? "border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
                                    : "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                                }`}
                              >
                                <Layers size={10} />
                                <span>
                                  {isBatchAuto ? "FEFO: " : "Batch: "}
                                  {selectedBatch.batch_number}
                                </span>
                                {selectedBatch.expiry_date ? (
                                  <span className="opacity-75">· {selectedBatch.expiry_date.slice(0, 10)}</span>
                                ) : null}
                              </button>
                            )
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          className="grid size-7 place-items-center rounded-[7px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 hover:bg-slate-50"
                          onClick={() => change(item.id, -1)}
                          aria-label={`Remove one ${item.name}`}
                        >
                          <Minus size={13} />
                        </button>
                        <span className="num min-w-8 px-1 text-center font-mono text-[12.5px] font-semibold text-slate-800">
                          {typeof qty === "number" && !Number.isInteger(qty) ? qty.toFixed(3) : qty}
                        </span>
                        <button
                          type="button"
                          className="grid size-7 place-items-center rounded-[7px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 hover:bg-slate-50"
                          onClick={() => change(item.id, 1)}
                          aria-label={`Add one ${item.name}`}
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                      <span className="num w-20 pt-1.5 text-right text-[13.5px] font-semibold text-slate-900">
                        {formatInr(effectivePricePaise(item) * qty)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Cart-Aware Suggested Add-ons Strip (Active POS Recommendation Rules) */}
          {entries.length > 0 && posSuggestedAddons.length > 0 ? (
            <div
              className={`border-t px-4 py-2 ${
                isDark
                  ? "border-slate-800 bg-violet-950/20"
                  : "border-[#ede9fe] bg-[#f5f3ff]/75"
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider ${
                    isDark ? "text-violet-300" : "text-[#6d28d9]"
                  }`}
                >
                  <TrendingUp size={11} />
                  {posSuggestedHeadline}
                </span>
                <span className="text-[10px] text-slate-400">1-tap add</span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {posSuggestedAddons.map((addon) => (
                  <button
                    key={addon.id}
                    type="button"
                    onClick={() => add(addon.id, 1)}
                    title={`Add ${addon.name} (${formatInr(addon.paise)})`}
                    className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition ${
                      isDark
                        ? "border-violet-800/70 bg-slate-900 text-slate-100 hover:border-violet-500 hover:bg-violet-950/60"
                        : "border-[#ddd6fe] bg-white text-slate-800 shadow-2xs hover:border-[#6d28d9] hover:bg-[#f3e8ff]/60"
                    }`}
                  >
                    <span className="max-w-[132px] truncate font-semibold">{addon.name}</span>
                    <span
                      className={`num text-[11px] font-semibold ${
                        isDark ? "text-violet-300" : "text-[#6d28d9]"
                      }`}
                    >
                      {formatInr(addon.paise)}
                    </span>
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-[#6d28d9] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      <Plus size={10} />
                      Add
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Cart Bottom Calculation & Loyalty Panel */}
          <div className={`space-y-3 border-t px-5 py-3.5 ${isDark ? "border-slate-800 bg-[#0f172a]" : "border-[#eef0f5] bg-[#fafbfe]"}`}>
            {/* 2-Column Inputs: Discount & Shipping / Delivery Fee (Items already carry exact GST) */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-semibold text-slate-500">Discount</label>
                  <div className="flex rounded-[4px] border border-slate-200 bg-slate-100 p-0.5 text-[9px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setDiscountMode("rupees")}
                      className={`px-1 rounded-[3px] transition ${discountMode === "rupees" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"}`}
                    >
                      ₹
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountMode("percent")}
                      className={`px-1 rounded-[3px] transition ${discountMode === "percent" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"}`}
                    >
                      %
                    </button>
                  </div>
                </div>
                <div className="mt-1 flex h-9 items-center rounded-[8px] border border-[#e2e8f0] bg-white px-2">
                  <span className="mr-1 text-[11px] font-semibold text-slate-400">
                    {discountMode === "rupees" ? "₹" : "%"}
                  </span>
                  <input
                    value={discountRupees}
                    onChange={(event) => setDiscountRupees(event.target.value)}
                    inputMode="decimal"
                    aria-label={`Discount in ${discountMode === "rupees" ? "rupees" : "percentage"}`}
                    placeholder="0"
                    className="num w-full bg-transparent text-[13px] font-semibold text-slate-800 outline-none"
                  />
                  {discountMode === "percent" && manualDiscountPaise > 0 ? (
                    <span className="text-[9.5px] font-semibold text-emerald-600 whitespace-nowrap">
                      -₹{(manualDiscountPaise / 100).toFixed(0)}
                    </span>
                  ) : null}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500">Shipping / Delivery Fee</label>
                <div className="mt-1 flex h-9 items-center rounded-[8px] border border-[#e2e8f0] bg-white px-2.5">
                  <span className="mr-1 text-[11px] font-semibold text-slate-400">₹</span>
                  <input
                    value={shippingRupees}
                    onChange={(e) => setShippingRupees(e.target.value)}
                    inputMode="decimal"
                    placeholder="0"
                    className="num w-full bg-transparent text-[13px] font-semibold text-slate-800 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Available Points & Redeem Row (Fixed: never mutates manual discountRupees) */}
            {settings.points ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#ede9fe] bg-[#f5f3ff]/80 px-3 py-2">
                <div className="flex flex-col">
                  <span className="text-[12px] font-medium text-slate-600">
                    Available Points <strong className="num ml-1 font-semibold text-[#6366f1]">{customer?.loyalty_points ?? 0}</strong>
                  </span>
                  {loyaltyDiscountPaise > 0 ? (
                    <span className="text-[11px] font-semibold text-emerald-700">
                      Redeeming {loyaltyCalculation.appliedPoints} pts (-{formatInr(loyaltyDiscountPaise)})
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={loyaltyPoints}
                    onChange={(event) => setLoyaltyPoints(event.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    aria-label="Points to redeem"
                    placeholder="0"
                    className="num h-8 w-16 rounded-[7px] border border-[#ddd6fe] bg-white px-2 text-center text-xs font-semibold text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customer) {
                        showNotice("Select or attach a customer first to redeem loyalty points.", "error");
                        return;
                      }
                      const pts = parseInt(loyaltyPoints, 10);
                      const maxPts = loyaltyCalculation.maxPoints;
                      if (isNaN(pts) || pts <= 0) {
                        showNotice("Enter a valid number of loyalty points.", "error");
                        return;
                      }
                      if (pts < posLoyaltyRules.minRedeemPoints) {
                        showNotice(`Minimum ${posLoyaltyRules.minRedeemPoints} points required to redeem.`, "error");
                        return;
                      }
                      if (pts > maxPts) {
                        setLoyaltyPoints(String(maxPts));
                        showNotice(`Capped to maximum eligible ${maxPts} points (${formatInr(maxPts * posLoyaltyRules.redeemPaisePerPoint)}).`, "ok");
                        return;
                      }
                      showNotice(
                        `Applied ${pts} loyalty points (-${formatInr(pts * posLoyaltyRules.redeemPaisePerPoint)}).`,
                        "ok",
                      );
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[7px] bg-[#6366f1] px-2.5 text-[11.5px] font-semibold text-white shadow-2xs transition hover:bg-[#4f46e5]"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!customer) {
                        showNotice("Select or attach a customer first to redeem rewards.", "error");
                        return;
                      }
                      if (loyaltyCalculation.appliedPoints > 0) {
                        setLoyaltyPoints("");
                        showNotice("Cleared loyalty points redemption.", "ok");
                        return;
                      }
                      if (loyaltyCalculation.maxPoints < posLoyaltyRules.minRedeemPoints) {
                        showNotice(
                          `Customer needs at least ${posLoyaltyRules.minRedeemPoints} redeemable points on this bill.`,
                          "error",
                        );
                        return;
                      }
                      setLoyaltyPoints(String(loyaltyCalculation.maxPoints));
                      showNotice(
                        `Redeeming max ${loyaltyCalculation.maxPoints} points (-${formatInr(loyaltyCalculation.maxPoints * posLoyaltyRules.redeemPaisePerPoint)}).`,
                        "ok",
                      );
                    }}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-[7px] border px-2.5 text-[11.5px] font-semibold transition ${
                      loyaltyCalculation.appliedPoints > 0
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-[#c4b5fd] bg-white text-[#6366f1] hover:bg-[#ede9fe]"
                    }`}
                  >
                    <Gift size={12} />
                    {loyaltyCalculation.appliedPoints > 0 ? "Clear Reward" : "Redeem Max"}
                  </button>
                </div>
              </div>
            ) : null}

            {/* Auto-Applied BOGO / Slab / Happy-Hour Promotions Strip */}
            {liveQuote &&
            ((liveQuote.applied_promotions?.length ?? 0) > 0 || (liveQuote.free_items?.length ?? 0) > 0) ? (
              <div className="rounded-[10px] border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-[11.5px] dark:border-emerald-900/70 dark:bg-emerald-950/35">
                <div className="flex items-center justify-between gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles size={12} className="shrink-0" />
                    Auto-Applied Offers
                  </span>
                  {promoDiscountPaise > 0 ? (
                    <span className="num font-bold">-{formatInr(promoDiscountPaise)}</span>
                  ) : null}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(liveQuote.applied_promotions ?? []).map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-300/70 bg-white/90 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300"
                    >
                      <span>{p.name}</span>
                      {p.discount_paise > 0 ? <span className="num">(-{formatInr(p.discount_paise)})</span> : null}
                    </span>
                  ))}
                  {(liveQuote.free_items ?? []).map((fi, idx) => (
                    <span
                      key={`${fi.store_item_id}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10.5px] font-bold text-white"
                    >
                      FREE &times;{fi.qty} {fi.name}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Subtotal, Discounts, GST Breakdown, Coupon & Shipping Lines */}
            <div className="space-y-1 text-[12.5px]">
              <div className="flex items-center justify-between text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  {isExclusiveGst ? "Subtotal (excl. GST)" : "Subtotal (incl. GST)"}
                  {quoteLoading ? <Loader2 size={11} className="animate-spin text-indigo-500" /> : null}
                </span>
                <span className="num font-semibold text-slate-800">{formatInr(total)}</span>
              </div>
              {promoDiscountPaise > 0 ? (
                <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Auto Promotions (BOGO / Slab)</span>
                  <span className="num font-semibold">-{formatInr(promoDiscountPaise)}</span>
                </div>
              ) : null}
              {manualDiscountPaise > 0 ? (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>Manual Discount</span>
                  <span className="num font-semibold">-{formatInr(manualDiscountPaise)}</span>
                </div>
              ) : null}
              {couponDiscountPaise > 0 && appliedCoupon ? (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>Coupon ({appliedCoupon.code})</span>
                  <span className="num font-semibold">-{formatInr(couponDiscountPaise)}</span>
                </div>
              ) : null}
              {loyaltyDiscountPaise > 0 ? (
                <div className="flex items-center justify-between text-emerald-700">
                  <span>Loyalty Points</span>
                  <span className="num font-semibold">-{formatInr(loyaltyDiscountPaise)}</span>
                </div>
              ) : null}
              {isExclusiveGst && quoteTaxTotalPaise > 0 ? (
                <>
                  {quoteIgstPaise > 0 ? (
                    <div className="flex items-center justify-between text-slate-600">
                      <span>IGST</span>
                      <span className="num font-semibold text-slate-800">+{formatInr(quoteIgstPaise)}</span>
                    </div>
                  ) : (
                    <>
                      {quoteCgstPaise > 0 ? (
                        <div className="flex items-center justify-between text-slate-600">
                          <span>CGST</span>
                          <span className="num font-semibold text-slate-800">+{formatInr(quoteCgstPaise)}</span>
                        </div>
                      ) : null}
                      {quoteSgstPaise > 0 ? (
                        <div className="flex items-center justify-between text-slate-600">
                          <span>SGST</span>
                          <span className="num font-semibold text-slate-800">+{formatInr(quoteSgstPaise)}</span>
                        </div>
                      ) : null}
                    </>
                  )}
                  {quoteCessPaise > 0 ? (
                    <div className="flex items-center justify-between text-slate-600">
                      <span>Cess</span>
                      <span className="num font-semibold text-slate-800">+{formatInr(quoteCessPaise)}</span>
                    </div>
                  ) : null}
                </>
              ) : !isExclusiveGst && quoteTaxTotalPaise > 0 ? (
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    Includes {quoteIgstPaise > 0 ? "IGST" : "CGST + SGST"}
                    {quoteCessPaise > 0 ? " + Cess" : ""}
                  </span>
                  <span className="num font-medium">{formatInr(quoteTaxTotalPaise)}</span>
                </div>
              ) : null}
              {shippingPaise > 0 ? (
                <div className="flex items-center justify-between text-slate-500">
                  <span>Shipping / Delivery Fee</span>
                  <span className="num font-semibold text-slate-800">+{formatInr(shippingPaise)}</span>
                </div>
              ) : null}
              {quoteRoundOffPaise !== 0 ? (
                <div className="flex items-center justify-between text-[11.5px] text-slate-500">
                  <span>Round Off</span>
                  <span className="num font-medium text-slate-700">
                    {quoteRoundOffPaise > 0 ? "+" : "-"}
                    {formatInr(Math.abs(quoteRoundOffPaise))}
                  </span>
                </div>
              ) : null}
            </div>

            {/* Promo Code Row */}
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Promo Code</p>
              <div className="flex gap-2">
                <input
                  value={promoCode}
                  onChange={(e) => {
                    setPromoCode(e.target.value.toUpperCase());
                    if (couponError) setCouponError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyPromoCode();
                    }
                  }}
                  placeholder="Enter coupon code"
                  className="h-9 flex-1 rounded-[8px] border border-[#e2e8f0] bg-white px-3 text-[12.5px] font-mono uppercase text-slate-800 outline-none focus:border-[#6366f1]"
                />
                <button
                  type="button"
                  disabled={couponValidating || !promoCode.trim() || total <= 0}
                  onClick={() => void applyPromoCode()}
                  className="h-9 cursor-pointer rounded-[8px] bg-[#6366f1] px-4 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-[#4f46e5] disabled:opacity-50"
                >
                  {couponValidating ? "Checking..." : "Apply"}
                </button>
              </div>
              {appliedCoupon ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-emerald-800">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <CheckCircle2 size={13} className="shrink-0 text-emerald-600" />
                    <span className="truncate">
                      {appliedCoupon.code} applied · -{formatInr(couponDiscountPaise)}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label="Remove coupon"
                    onClick={() => {
                      setAppliedCoupon(null);
                      setPromoCode("");
                      setCouponError(null);
                    }}
                    className="shrink-0 text-emerald-700 hover:text-rose-600 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : null}
              {couponError ? (
                <p
                  role="alert"
                  className="mt-1.5 rounded-[8px] border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-rose-700"
                >
                  {couponError}
                </p>
              ) : null}
            </div>

            {receipt ? (
              <p
                className={`flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[12px] font-semibold ${
                  receiptTone === "error"
                    ? "bg-rose-50 text-[#be123c]"
                    : "bg-emerald-50 text-[#15803d]"
                }`}
              >
                {receiptTone === "ok" ? <CheckCircle2 size={14} /> : null}
                <span>{receipt}</span>
              </p>
            ) : null}
          </div>
        </section>

        {/* PRODUCT CATALOG & PAGINATION PANEL */}
        <section
          className={`pos-panel relative min-h-0 flex-col ${
            mobilePane === "catalog" ? "flex" : "hidden lg:flex"
          } ${isDark ? "bg-[#0b0f19]" : "bg-[#f8f9fc]"} ${
            settings.cartPosition === "left" ? "order-2" : "order-1"
          }`}
        >
          {/* Search Bar Header */}
          <div className="pos-panel flex items-center gap-2.5 border-b border-[#e5e8f0] bg-white px-5 py-3">
            <label className="flex h-10 flex-1 items-center gap-2.5 rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-sm text-slate-400 transition focus-within:border-[#6366f1] focus-within:bg-white">
              <ScanLine size={16} className="text-slate-400" />
              <input
                data-testid="barcode-search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void scan(query);
                  }
                }}
                placeholder="Scan/Search Product by Code Or Name"
                className="w-full bg-transparent text-[13px] font-medium text-slate-800 placeholder:text-slate-400 outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => void scan(query)}
              className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-slate-700 shadow-2xs transition hover:border-indigo-300 hover:text-[#6366f1] cursor-pointer"
            >
              <ScanLine size={15} />
              Scan
            </button>
          </div>

          {/* Compact Product Card Grid (Virtualized for >48 SKUs) */}
          <PosVirtualCatalogGrid
            items={pageItems}
            lines={lines}
            settings={settings}
            isDark={isDark}
            showPopularInPos={showPopularInPos}
            count={count}
            totalDuePaise={totalDuePaise}
            resolveProductImage={resolveProductImage}
            onItemClick={handleItemClick}
            onOpenMobileCart={() => setMobilePane("cart")}
          />

          {/* Right Panel Pagination Row (Matches Image 1) */}
          <div className="pos-panel flex h-12 shrink-0 items-center justify-between border-t border-[#e5e8f0] bg-white px-5 text-[12px] text-slate-500">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="grid size-7 place-items-center rounded-[7px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft size={14} />
            </button>

            <div className="flex items-center gap-4">
              <div className="text-center leading-tight">
                <p className="text-[11px] font-semibold text-slate-700">Page {page}</p>
                <p className="text-[10px] text-slate-400">{visible.length} products</p>
              </div>
              <div className="flex items-center gap-1">
                {Array.from({ length: Math.min(pageCount, 5) }).map((_, idx) => {
                  const p = idx + 1;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPage(p)}
                      className={`num grid size-7 place-items-center rounded-[7px] text-[12px] font-semibold transition ${
                        page === p
                          ? "bg-[#6366f1] text-white shadow-2xs"
                          : "pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {p}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={page >= pageCount}
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              className="grid size-7 place-items-center rounded-[7px] pos-icon-btn border border-[#e2e8f0] bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </section>
      </div>

      {/* =====================================================================
          FULL-WIDTH STICKY BOTTOM BAR (Matches Image 1)
         ===================================================================== */}
      <footer className="pos-panel flex h-[64px] shrink-0 items-center justify-between border-t border-[#e5e8f0] bg-white px-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="mr-2 inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-600">
            <span className="size-2 rounded-full bg-emerald-500" />
            Online <span className="font-normal text-slate-400">· synced</span>
          </span>

          <a
            href="/"
            className="pos-icon-btn inline-flex h-10 items-center gap-2 rounded-[10px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Home size={15} className="text-slate-500" />
            Home
          </a>

          <button
            type="button"
            onClick={() => {
              resetCartState();
              setReceipt(null);
            }}
            className="pos-icon-btn inline-flex h-10 items-center gap-2 rounded-[10px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <RotateCcw size={15} className="text-slate-500" />
            Reset
          </button>

          <button
            type="button"
            onClick={() => {
              void loadPosOrders({ quiet: true });
              setPosOrdersTab("held");
              setPanel("pos-orders");
            }}
            className="pos-icon-btn relative inline-flex h-10 items-center gap-2 rounded-[10px] border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
          >
            <FileText size={15} className="text-slate-500" />
            <span>Recent Drafts</span>
            {holds.length > 0 ? (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white shadow-xs tabular-nums">
                {holds.length}
              </span>
            ) : null}
          </button>

          {lastSaleId ? (
            <>
              <button
                type="button"
                onClick={() => void voidLast()}
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100"
              >
                Void
              </button>
              <button
                type="button"
                onClick={() => void openPosReceipt(lastSaleId)}
                aria-label="View receipt"
                className="inline-flex h-10 items-center gap-1.5 rounded-[10px] border border-[#e2e8f0] bg-white px-3.5 text-[12.5px] font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
              >
                <Printer size={15} />
                Receipt
              </button>
            </>
          ) : null}
          {lastVoidSlip ? (
            <button
              type="button"
              onClick={() => printVoidSlip(lastVoidSlip)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-[10px] border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Printer size={14} />
              Print Void Slip
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total Payable</p>
            <p className="num text-[20px] font-semibold leading-tight text-slate-900">
              {formatInr(totalDuePaise)}
            </p>
          </div>

          <button
            type="button"
            disabled={total === 0 || !settings.holdSales}
            onClick={() => void park()}
            className="inline-flex h-11 items-center gap-2 rounded-[12px] border border-amber-300/80 bg-gradient-to-r from-amber-500 to-amber-600 px-5 text-[14px] font-semibold text-white shadow-md transition hover:opacity-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <Pause size={16} strokeWidth={2.4} />
            Hold
          </button>

          <button
            type="button"
            data-testid="pay-button"
            disabled={total === 0}
            onClick={() => {
              if (settings.tapSound) playPosSound(settings.soundTone, settings.soundVolume);
              setReceipt(null);
              setTenderRupees((totalDuePaise / 100).toFixed(2));
              setPanel("pay");
            }}
            className="inline-flex h-11 items-center gap-2 rounded-[12px] bg-gradient-to-r from-[#6366f1] to-[#8b5cf6] px-7 text-[15px] font-semibold text-white shadow-md transition hover:opacity-95 disabled:opacity-45 cursor-pointer"
          >
            <Check size={17} strokeWidth={2.6} />
            Pay Now
          </button>
        </div>
      </footer>

      {/* =====================================================================
          1. DEDICATED RIGHT-SIDE SLIDE-OVER DRAWER FOR POS & ONLINE ORDERS
         ===================================================================== */}
      {(panel === "pos-orders" || panel === "holds") && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[2px] transition-opacity"
          onClick={() => setPanel(null)}
        >
          <div
            className="h-full w-full max-w-[560px] bg-white shadow-2xl flex flex-col overflow-hidden border-l border-slate-200 animate-in slide-in-from-right duration-300"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-white">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Ticket size={16} />
                </div>
                <h2 className="text-base font-bold text-slate-900">Orders</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadPosOrders({ quiet: true })}
                  disabled={posOrdersLoading}
                  title="Refresh orders"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={14} className={posOrdersLoading ? "animate-spin" : ""} />
                </button>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  aria-label="Close orders panel"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* 3 Top Tabs: Orders, Held Orders, Cancelled Orders */}
            <div className="border-b border-slate-200 bg-slate-50/60 px-4 py-3">
              <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-100/90 p-1">
                {[
                  { id: "orders", label: "Orders", count: regularPosOrders.length, icon: ShoppingBag },
                  { id: "held", label: "Held Orders", count: holds.length, icon: Pause },
                  { id: "cancelled", label: "Cancelled Orders", count: cancelledPosOrders.length, icon: X },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = (panel === "holds" && tab.id === "held") || (panel === "pos-orders" && posOrdersTab === tab.id);
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        if (tab.id === "held") {
                          setPanel("holds");
                          setPosOrdersTab("held");
                        } else {
                          setPanel("pos-orders");
                          setPosOrdersTab(tab.id as "orders" | "cancelled");
                        }
                      }}
                      className={`relative flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition cursor-pointer ${
                        active
                          ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      <Icon size={13} />
                      <span className="truncate">{tab.label}</span>
                      {tab.count > 0 ? (
                        <span
                          className={`absolute -top-1.5 -right-1 flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[9.5px] font-bold leading-none ring-2 ring-white tabular-nums ${
                            tab.id === "cancelled"
                              ? "bg-rose-600 text-white"
                              : tab.id === "held"
                                ? "bg-amber-600 text-white"
                                : "bg-indigo-600 text-white"
                          }`}
                        >
                          {tab.count > 99 ? "99+" : tab.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body Content */}
            <div className="flex-1 overflow-y-auto space-y-2.5 bg-slate-50/80 p-3">
              {posOrdersTab === "held" || panel === "holds" ? (
                /* PARKED DRAFTS VIEW */
                holds.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                      <Pause size={24} />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-slate-700">No Held Orders</p>
                    <p className="text-xs text-slate-400 max-w-xs mt-1">
                      Press &quot;Hold (Pause)&quot; in the POS register to park bills temporarily.
                    </p>
                  </div>
                ) : (
                  holds.map((hold, idx) => (
                    <div
                      key={hold.id}
                      className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_6px_18px_rgba(15,23,42,0.04)] hover:border-slate-300 transition space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-xs font-semibold text-accent">
                            #{idx + 1}
                          </span>
                          <span className="truncate text-[13.5px] font-semibold text-slate-900">
                            {hold.label || `Draft Ticket (${hold.id.slice(0, 8)})`}
                          </span>
                        </div>
                        <span className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          {hold.lines.reduce((acc, l) => acc + l.qty, 0)} items
                        </span>
                      </div>

                      <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                        <div className="text-[12px] text-slate-500">
                          Items: {hold.lines.map((l) => `${l.qty}×`).join(", ")}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => printHeldEstimate(hold)}
                            className="inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                          >
                            <Printer size={12} />
                            Print Estimate
                          </button>
                          <button
                            type="button"
                            onClick={() => void discardHold(hold.id)}
                            className="inline-flex h-8.5 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition cursor-pointer"
                          >
                            <Trash2 size={12} />
                            Discard
                          </button>
                          <button
                            type="button"
                            onClick={() => void recall(hold)}
                            className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95 shadow-2xs transition cursor-pointer"
                          >
                            <RotateCcw size={12} />
                            Recall to Register
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )
              ) : (
                /* LIVE ORDERS & SALES VIEW */
                posOrdersLoading ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <RefreshCw size={24} className="animate-spin text-indigo-600" />
                    <p className="mt-2 text-xs font-medium text-slate-500">Loading live storefront &amp; POS orders...</p>
                  </div>
                ) : filteredPosOrders.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                      <ShoppingBag size={24} />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-slate-700">
                      {posOrdersTab === "cancelled" ? "No Cancelled Orders" : "No Orders"}
                    </p>
                    <p className="text-xs text-slate-400 max-w-xs mt-1">
                      {posOrdersTab === "cancelled"
                        ? "Cancelled and refunded orders from this branch will appear here."
                        : "New orders from the online storefront or POS counter will appear here in real time."}
                    </p>
                  </div>
                ) : (
                  filteredPosOrders.map((order) => {
                    const isOnline = order.channel === "online";
                    const isDelivery = order.fulfillment === "delivery";
                    const statusColors: Record<string, { bg: string; text: string; border: string }> = {
                      placed: { bg: "bg-amber-50", text: "text-amber-800", border: "border-amber-200" },
                      accepted: { bg: "bg-blue-50", text: "text-blue-800", border: "border-blue-200" },
                      packing: { bg: "bg-indigo-50", text: "text-indigo-800", border: "border-indigo-200" },
                      ready: { bg: "bg-purple-50", text: "text-purple-800", border: "border-purple-200" },
                      ready_for_pickup: { bg: "bg-purple-50", text: "text-purple-800", border: "border-purple-200" },
                      out_for_delivery: { bg: "bg-sky-50", text: "text-sky-800", border: "border-sky-200" },
                      delivered: { bg: "bg-emerald-50", text: "text-emerald-800", border: "border-emerald-200" },
                      picked_up: { bg: "bg-emerald-50", text: "text-emerald-800", border: "border-emerald-200" },
                      completed: { bg: "bg-emerald-50", text: "text-emerald-800", border: "border-emerald-200" },
                      cancelled: { bg: "bg-rose-50", text: "text-rose-800", border: "border-rose-200" },
                      rejected: { bg: "bg-rose-50", text: "text-rose-800", border: "border-rose-200" },
                      voided: { bg: "bg-rose-50", text: "text-rose-800", border: "border-rose-200" },
                    };
                    const color = statusColors[order.status] || {
                      bg: "bg-slate-100",
                      text: "text-slate-700",
                      border: "border-slate-200",
                    };
                    const channelLabel =
                      order.channel === "kiosk" ? "Kiosk" : isOnline ? "Online" : "Counter";
                    const fulfillmentLabel = isDelivery ? "Delivery" : "Pickup";
                    const noteToken = String(order.order_notes || "").match(/^K-0*(\d+)\b/i);
                    const tokenRaw =
                      order.token_number != null && Number(order.token_number) > 0
                        ? String(Number(order.token_number))
                        : String(order.token_display || order.display_token || noteToken?.[1] || "")
                            .replace(/^#/, "")
                            .replace(/^K-/i, "");
                    const token = /^\d+$/.test(tokenRaw) ? String(parseInt(tokenRaw, 10)) : tokenRaw;
                    const noteText = String(order.order_notes || "")
                      .replace(/^K-0*\d+\s*·\s*/i, "")
                      .replace(/^\d+\s*·\s*/, "")
                      .trim();
                    const isPaid =
                      order.payment_status === "paid" || order.payment_status === "captured";
                    const isRefunded = order.payment_status === "refunded";
                    const isCancelledOrClosed = ["cancelled", "rejected", "voided"].includes(
                      String(order.status || ""),
                    );
                    const totalFormatted = `₹${((order.total_paise || 0) / 100).toFixed(2)}`;
                    const mapsHref =
                      order.live_location_url ||
                      (order.address
                        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                            [order.address, order.city, order.pincode].filter(Boolean).join(", "),
                          )}`
                        : null);
                    const timeStr = new Date(order.created_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    });

                    return (
                      <div
                        key={`${order.channel}-${order.id}`}
                        className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-[0_6px_18px_rgba(15,23,42,0.04)] space-y-3"
                      >
                        {/* Top Header Row: Token Square + Order Details + Total Amount */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            {token ? (
                              <span className="inline-flex size-12 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-ink leading-none shadow-2xs">
                                <span className="text-[8.5px] font-semibold uppercase tracking-wider opacity-85">
                                  Token
                                </span>
                                <span className="mt-0.5 text-[18px] font-semibold tabular-nums leading-none">
                                  {token}
                                </span>
                              </span>
                            ) : null}

                            <div className="min-w-0 flex-1 space-y-1.5">
                              {/* Line 1: Order # + Time */}
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[14px] font-semibold tracking-tight text-slate-900">
                                  {order.number}
                                </span>
                                <span className="inline-flex items-center gap-1 text-[12px] text-slate-500">
                                  <Clock size={12} className="text-slate-400" />
                                  {timeStr}
                                </span>
                              </div>

                              {/* Line 2: Channel, Fulfillment & Customer Pills */}
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium ${
                                    isOnline
                                      ? "border-sky-200 bg-sky-50 text-sky-700"
                                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  }`}
                                >
                                  {order.channel === "kiosk" ? (
                                    <ShoppingBag size={11} />
                                  ) : isOnline ? (
                                    <Globe size={11} />
                                  ) : (
                                    <Store size={11} />
                                  )}
                                  {channelLabel}
                                </span>
                                {isOnline ? (
                                  <span className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700">
                                    {isDelivery ? <Truck size={11} /> : <ShoppingBag size={11} />}
                                    {fulfillmentLabel}
                                  </span>
                                ) : null}
                                <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 truncate max-w-[170px]">
                                  {order.customer_name || "Walk-in Customer"}
                                </span>
                                {order.customer_phone ? (
                                  <a
                                    href={`tel:${order.customer_phone}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-accent hover:text-accent"
                                  >
                                    <Phone size={10} />
                                    {order.customer_phone}
                                  </a>
                                ) : null}
                              </div>

                              {/* Line 3: Address + Open in Maps */}
                              {order.address ? (
                                <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-slate-500">
                                  <MapPin size={12} className="shrink-0 text-slate-400" />
                                  <span className="truncate max-w-[235px]">
                                    {[order.address, order.city, order.pincode].filter(Boolean).join(", ")}
                                  </span>
                                  {order.delivery_slot ? (
                                    <span className="text-[11px] font-medium text-accent">
                                      ({order.delivery_slot})
                                    </span>
                                  ) : null}
                                  {mapsHref ? (
                                    <a
                                      href={mapsHref}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="font-semibold text-accent hover:underline shrink-0"
                                    >
                                      Open in Maps
                                    </a>
                                  ) : null}
                                </div>
                              ) : null}

                              {/* Line 4: Status Pill + Payment Status Pill */}
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${color.bg} ${color.text} ${color.border}`}
                                >
                                  <span className="size-1.5 rounded-full bg-current" />
                                  {String(order.status || "open").replace(/_/g, " ")}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${
                                    isRefunded
                                      ? "border-rose-200 bg-rose-50 text-rose-700"
                                      : isPaid
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                        : "border-amber-200 bg-amber-50 text-amber-800"
                                  }`}
                                >
                                  {isRefunded ? "Refunded" : isPaid ? "Paid" : "Payment pending"}
                                </span>
                                <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-medium uppercase text-slate-600">
                                  {order.payment_method || "Counter"}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Top-Right Total Price */}
                          <div className="shrink-0 text-right font-mono text-[16.5px] font-semibold text-slate-900 tabular-nums">
                            {totalFormatted}
                          </div>
                        </div>

                        {/* Amount Due Bar (matching Image 1) */}
                        {!isPaid && !isRefunded && !isCancelledOrClosed ? (
                          <div className="flex items-center justify-between rounded-xl border border-amber-200/90 bg-amber-50/85 px-3.5 py-2 text-[13px] font-medium text-amber-950">
                            <span className="inline-flex items-center gap-2">
                              <Wallet size={14} className="text-amber-700" />
                              Amount due
                            </span>
                            <span className="font-mono font-semibold tabular-nums text-amber-950">
                              {totalFormatted}
                            </span>
                          </div>
                        ) : null}

                        {/* Items Summary Container (matching Image 1) */}
                        <div className="rounded-xl border border-slate-200/70 bg-slate-50/90 px-3.5 py-2.5 space-y-1.5">
                          {(order.lines || []).length === 0 ? (
                            <div className="text-[12px] text-slate-400">No line items recorded</div>
                          ) : (
                            (order.lines || []).map((line: any, lIdx: number) => (
                              <div
                                key={lIdx}
                                className="flex items-center justify-between gap-3 text-[13px] text-slate-800"
                              >
                                <span className="truncate font-medium">
                                  <span className="text-slate-500 font-semibold mr-1.5">{line.qty}×</span>
                                  {line.name}
                                </span>
                                <span className="shrink-0 font-mono text-[12.5px] font-medium text-slate-600 tabular-nums">
                                  ₹
                                  {(
                                    ((line.total_paise || line.qty * (line.unit_price_paise || 0)) || 0) /
                                    100
                                  ).toFixed(2)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>

                        {noteText ? (
                          <div className="rounded-xl border border-amber-200/60 bg-amber-50/70 px-3 py-2 text-[12px] text-amber-900">
                            <span className="font-semibold">Note:</span> {noteText}
                          </div>
                        ) : null}

                        {isCancelledOrClosed ? (
                          <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2 text-[12px] text-rose-800 space-y-0.5">
                            <div className="flex items-center justify-between gap-2 font-semibold">
                              <span>{order.cancel_reason || "Cancelled"}</span>
                              <span className="text-[10.5px] uppercase">
                                {order.refund_status === "refunded"
                                  ? `Refunded ₹${((order.refunded_paise || order.total_paise || 0) / 100).toFixed(2)}`
                                  : isPaid
                                    ? "Payment kept on record"
                                    : "No payment recorded"}
                              </span>
                            </div>
                            {order.cancel_comments ? (
                              <p className="text-rose-700">{order.cancel_comments}</p>
                            ) : null}
                          </div>
                        ) : null}

                        {/* Clean 2-Row Action Footer matching Image 1 */}
                        <div className="space-y-2 pt-0.5">
                          {isOnline && order.status === "placed" ? (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => void transitionPosOrder(order.id, "rejected")}
                                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 text-[13px] font-semibold text-white shadow-2xs transition hover:bg-amber-700 cursor-pointer"
                              >
                                <X size={14} />
                                Reject
                              </button>
                              <button
                                type="button"
                                onClick={() => void transitionPosOrder(order.id, "accepted")}
                                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95 cursor-pointer"
                              >
                                <Check size={14} />
                                Accept
                              </button>
                            </div>
                          ) : null}

                          {isOnline && order.status === "accepted" ? (
                            <button
                              type="button"
                              onClick={() => void transitionPosOrder(order.id, "packing")}
                              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95 cursor-pointer"
                            >
                              <Package size={14} />
                              Start Packing
                            </button>
                          ) : null}

                          {isOnline && order.status === "packing" ? (
                            <button
                              type="button"
                              onClick={() => void transitionPosOrder(order.id, "ready")}
                              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-3 text-[13px] font-semibold text-white shadow-2xs transition hover:bg-purple-700 cursor-pointer"
                            >
                              <CheckCircle2 size={14} />
                              Mark Ready
                            </button>
                          ) : null}

                          {isOnline && order.status === "ready" && isDelivery ? (
                            <button
                              type="button"
                              onClick={() => void transitionPosOrder(order.id, "out_for_delivery")}
                              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-[13px] font-semibold text-white shadow-2xs transition hover:bg-sky-700 cursor-pointer"
                            >
                              <Truck size={14} />
                              Dispatch Order
                            </button>
                          ) : null}

                          {isOnline && order.status === "ready" && !isDelivery ? (
                            <button
                              type="button"
                              onClick={() => void transitionPosOrder(order.id, "picked_up")}
                              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[13px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 cursor-pointer"
                            >
                              <CheckCircle2 size={14} />
                              Mark Picked Up
                            </button>
                          ) : null}

                          {isOnline && order.status === "out_for_delivery" ? (
                            <button
                              type="button"
                              onClick={() => void transitionPosOrder(order.id, "delivered")}
                              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[13px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 cursor-pointer"
                            >
                              <CheckCircle2 size={14} />
                              Mark Delivered
                            </button>
                          ) : null}

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => printOrderReceipt(order)}
                              title="Print customer receipt / invoice"
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                            >
                              <Printer size={13} className="text-slate-500" />
                              Print receipt
                            </button>
                            <button
                              type="button"
                              onClick={() => printPackingSlip(order)}
                              title="Print retail packing slip"
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[12.5px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                            >
                              <FileText size={13} className="text-slate-500" />
                              Print Slip
                            </button>
                            {!["cancelled", "rejected", "voided", "delivered", "picked_up"].includes(
                              String(order.status || ""),
                            ) ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setCancelTarget({
                                    id: order.id,
                                    number: order.number,
                                    total_paise: Number(order.total_paise || 0),
                                    payment_status: order.payment_status,
                                  })
                                }
                                title="Cancel order"
                                aria-label="Cancel order"
                                className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-500 transition hover:bg-rose-50 cursor-pointer"
                              >
                                <X size={15} />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          2. CENTERED MODAL FOR SHIFT, CUSTOMER, PAY, RETURN, SETTINGS, TODAY
         ===================================================================== */}
      {panel && panel !== "pos-orders" && panel !== "holds" ? (
        <div
          className="fixed inset-0 z-20 grid place-items-center bg-slate-900/45 p-4 backdrop-blur-xs"
          onClick={() => {
            setCustomerQuickAddMode(false);
            setPanel(null);
          }}
        >
          <div
            className={
              panel === "customer"
                ? "max-h-[88vh] w-full max-w-[440px] overflow-hidden rounded-3xl border border-line/80 bg-surface shadow-2xl flex flex-col"
                : "max-h-[90vh] w-full max-w-3xl overflow-auto rounded-[16px] border border-[#eceef3] bg-white shadow-xl"
            }
            onClick={(event) => event.stopPropagation()}
          >
            {panel === "shift" ? (
              <PosShiftPanel
                shiftOpen={shiftOpen}
                shiftSummary={shiftSummary}
                noteCounts={noteCounts}
                setNoteCounts={setNoteCounts}
                cashRupees={cashRupees}
                setCashRupees={setCashRupees}
                cashReason={cashReason}
                setCashReason={setCashReason}
                openingRupees={openingRupees}
                setOpeningRupees={setOpeningRupees}
                onMoveCash={(dir) => void moveCash(dir)}
                onPrintShiftReport={() => printShiftReport()}
                onCloseShift={() => void closeShift()}
                onOpenShift={() => void openShift()}
                onClosePanel={() => setPanel(null)}
              />
            ) : null}

            {panel === "customer" ? (() => {
              const qLower = customerQuery.trim().toLowerCase();
              const filteredList = qLower
                ? customers.filter(
                    (c) =>
                      c.name.toLowerCase().includes(qLower) ||
                      (c.phone_e164 || "").toLowerCase().includes(qLower) ||
                      (c.email || "").toLowerCase().includes(qLower),
                  )
                : customers;
              const AVATAR_TONES = [
                "bg-emerald-500 text-white",
                "bg-amber-500 text-white",
                "bg-blue-500 text-white",
                "bg-pink-500 text-white",
                "bg-sky-500 text-white",
                "bg-teal-500 text-white",
                "bg-rose-500 text-white",
                "bg-violet-500 text-white",
              ];
              return (
                <div className="flex flex-col max-h-[88vh]">
                  {/* Vibrant Header Bar matching Reference Image 1 (Platform Purple Theme) */}
                  <div className="relative bg-gradient-to-r from-accent via-accent to-accent-strong px-5 py-4 text-accent-ink shrink-0">
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/15 border border-white/20 backdrop-blur-xs">
                          {customerQuickAddMode ? <UserPlus className="h-5 w-5" /> : <Users className="h-5 w-5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/75">
                            CUSTOMER
                          </div>
                          <h2 className="truncate text-[17px] font-bold leading-tight tracking-tight text-white">
                            {customerQuickAddMode ? "Quick Add Customer" : "Select Customer"}
                          </h2>
                          {!customerQuickAddMode ? (
                            <div className="mt-0.5 text-[11px] font-medium text-white/80 tabular-nums">
                              {filteredList.length} / {customers.length}
                            </div>
                          ) : (
                            <div className="mt-0.5 text-[11px] font-medium text-white/80">
                              Instant POS profile &amp; loyalty lookup
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {settings.quickAdd ? (
                          customerQuickAddMode ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomerQuickAddMode(false);
                                setQuickCustError(null);
                              }}
                              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/30 bg-white/15 px-3 text-[11.5px] font-semibold text-white transition hover:bg-white/25"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" /> Back
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomerQuickAddMode(true);
                                setQuickCustError(null);
                                if (customerQuery.trim()) {
                                  if (/^\+?\d[\d\s-]{5,}$/.test(customerQuery.trim())) {
                                    setQuickCustPhone(customerQuery.trim());
                                  } else {
                                    setQuickCustName(customerQuery.trim());
                                  }
                                }
                              }}
                              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/30 bg-white/15 px-3 text-[11.5px] font-semibold text-white transition hover:bg-white/25"
                            >
                              <UserPlus className="h-3.5 w-3.5" /> Quick Add Customer
                            </button>
                          )
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            setCustomerQuickAddMode(false);
                            setPanel(null);
                          }}
                          aria-label="Close customer dialog"
                          className="grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {customerQuickAddMode ? (
                    /* Inline Quick Add Customer Form (existing POST /api/v1/customers) */
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void attachCustomer({
                          name: quickCustName,
                          phone: quickCustPhone,
                          email: quickCustEmail,
                          gstin: quickCustGstin,
                        });
                      }}
                      className="p-5 space-y-4 overflow-y-auto"
                    >
                      {quickCustError ? (
                        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                          {quickCustError}
                        </div>
                      ) : null}

                      <div>
                        <label className="block text-xs font-semibold text-ink mb-1.5">
                          Full Name <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          autoFocus
                          value={quickCustName}
                          onChange={(e) => setQuickCustName(e.target.value)}
                          placeholder="e.g. Aarav Sharma"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-sm text-ink outline-none focus:border-accent"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-ink mb-1.5">
                          Mobile Number
                        </label>
                        <div className="relative">
                          <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                          <input
                            type="tel"
                            value={quickCustPhone}
                            onChange={(e) => setQuickCustPhone(e.target.value)}
                            placeholder="+91 98765 43210"
                            className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3.5 font-mono text-sm text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-ink mb-1.5">
                            Email <span className="font-normal text-muted">(optional)</span>
                          </label>
                          <input
                            type="email"
                            value={quickCustEmail}
                            onChange={(e) => setQuickCustEmail(e.target.value)}
                            placeholder="customer@email.com"
                            className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 text-xs text-ink outline-none focus:border-accent"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-ink mb-1.5">
                            GSTIN <span className="font-normal text-muted">(optional)</span>
                          </label>
                          <input
                            type="text"
                            value={quickCustGstin}
                            onChange={(e) => setQuickCustGstin(e.target.value.toUpperCase())}
                            placeholder="29ABCDE1234F1Z5"
                            className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
                        <button
                          type="button"
                          onClick={() => setCustomerQuickAddMode(false)}
                          className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-bg"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={quickCustSaving}
                          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-strong disabled:opacity-60"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          {quickCustSaving ? "Creating..." : "Create & Select Customer"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    /* Select Customer List View matching Reference Image 1 */
                    <>
                      <div className="border-b border-line/80 bg-surface px-4 py-3 shrink-0">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                          <input
                            value={customerQuery}
                            onChange={(event) => {
                              const nextVal = event.target.value;
                              setCustomerQuery(nextVal);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void openCustomers(customerQuery);
                              }
                            }}
                            placeholder="Search by name or phone..."
                            autoFocus
                            className="h-10 w-full rounded-xl border border-line bg-bg pl-10 pr-20 text-sm text-ink placeholder:text-muted outline-none transition focus:border-accent focus:bg-surface"
                          />
                          {customerQuery ? (
                            <button
                              type="button"
                              onClick={() => void openCustomers(customerQuery)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-lg bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-strong hover:bg-accent hover:text-accent-ink transition"
                            >
                              Find
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                        {/* No Customer / Clear Selection Row */}
                        <button
                          type="button"
                          onClick={() => {
                            setCustomer(null);
                            setPanel(null);
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3 py-2.5 text-left transition ${
                            !customer
                              ? "border-accent/40 bg-accent-soft/50"
                              : "border-transparent hover:bg-bg"
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-500">
                              <XCircle className="h-5 w-5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-ink">No customer</div>
                              <div className="text-[11.5px] text-muted">Clear selection (Walk-in checkout)</div>
                            </div>
                          </div>
                          {!customer ? (
                            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                            </span>
                          ) : null}
                        </button>

                        {filteredList.length === 0 ? (
                          <div className="py-10 text-center space-y-2">
                            <p className="text-xs font-medium text-muted">No matching customers found.</p>
                            {settings.quickAdd ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomerQuickAddMode(true);
                                  setQuickCustName(customerQuery.trim());
                                }}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent-strong hover:bg-accent hover:text-accent-ink transition"
                              >
                                <UserPlus className="h-3.5 w-3.5" /> Add &ldquo;{customerQuery.trim() || "New Customer"}&rdquo;
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          filteredList.map((row, idx) => {
                            const isSelected = customer?.id === row.id;
                            const initial = (row.name || "?").trim().charAt(0).toUpperCase() || "?";
                            const toneClass = AVATAR_TONES[idx % AVATAR_TONES.length]!;
                            return (
                              <button
                                key={row.id}
                                type="button"
                                onClick={() => {
                                  setCustomer(row);
                                  setPanel(null);
                                }}
                                className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3 py-2.5 text-left transition ${
                                  isSelected
                                    ? "border-accent/50 bg-accent-soft/55 shadow-2xs"
                                    : "border-transparent hover:bg-bg"
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold shadow-2xs ${toneClass}`}
                                  >
                                    {initial}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className={`truncate text-sm font-semibold ${isSelected ? "text-accent-strong" : "text-ink"}`}>
                                        {row.name}
                                      </span>
                                      {row.loyalty_points != null && row.loyalty_points > 0 ? (
                                        <span className="rounded-full bg-accent-soft border border-accent/20 px-2 py-0.5 text-[10px] font-bold text-accent-strong">
                                          {row.loyalty_points} pts
                                        </span>
                                      ) : null}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11.5px] text-muted">
                                      <Phone className="h-3 w-3 shrink-0 opacity-70" />
                                      <span className="truncate">{row.phone_e164 || "No phone number"}</span>
                                    </div>
                                  </div>
                                </div>
                                {isSelected ? (
                                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-accent-ink shadow-2xs">
                                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                                  </span>
                                ) : null}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })() : null}

            {panel === "pay" ? (
              <div className="p-6 sm:p-8">
                {/* Top Header */}
                <div className="flex items-center justify-between pb-5 border-b border-slate-100">
                  <div>
                    <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">Take payment</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Select method and complete</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPanel(null)}
                    className="h-8 w-8 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-500 flex items-center justify-center transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* 2-Column Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-6">
                  {/* LEFT COLUMN */}
                  <div className="space-y-4">
                    {/* Amount Due Card */}
                    <div className="rounded-2xl bg-[#0f172a] text-white text-center py-7 px-4 shadow-sm">
                      <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400">AMOUNT DUE</p>
                      <p className="num text-4xl font-extrabold tracking-tight mt-1 text-white">
                        {formatInr(totalDuePaise)}
                      </p>
                    </div>

                    {/* Multi-tender toggle */}
                    <div className="pt-1 flex items-center justify-between text-xs text-slate-500 px-1">
                      <span>Need split billing?</span>
                      <button
                        type="button"
                        onClick={() => setIsSplitTender(!isSplitTender)}
                        className="text-xs font-bold text-indigo-600 hover:underline cursor-pointer"
                      >
                        {isSplitTender ? "Single Tender" : "Split Tender (Multi-Pay)"}
                      </button>
                    </div>
                  </div>

                  {/* RIGHT COLUMN */}
                  <div>
                    {!isSplitTender ? (
                      <div>
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                          PAYMENT METHOD
                        </div>

                        {/* 6-Grid Method Selector */}
                        <div className="grid grid-cols-2 gap-3">
                          {/* 1. Cash */}
                          <button
                            type="button"
                            data-testid="cash-payment"
                            onClick={() => {
                              if (settings.tapSound) playPosSound("click", settings.soundVolume);
                              setPayMethod("cash");
                            }}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                              payMethod === "cash"
                                ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="h-8 w-8 rounded-lg bg-indigo-100/60 text-indigo-600 flex items-center justify-center">
                              <Banknote className="h-5 w-5" />
                            </div>
                            <div className="mt-2">
                              <div className="text-sm font-bold text-slate-900">Cash</div>
                              <div className="text-[11px] text-slate-500">Tender &amp; change</div>
                            </div>
                          </button>

                          {/* Gift Card / Voucher Tender (with live Balance Lookup) */}
                          {giftVoucherEnabled ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (settings.tapSound) playPosSound("click", settings.soundVolume);
                              setPayMethod("gift_voucher");
                            }}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                              payMethod === "gift_voucher"
                                ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="h-8 w-8 rounded-lg bg-violet-100/80 text-violet-600 flex items-center justify-center">
                              <Gift className="h-5 w-5" />
                            </div>
                            <div className="mt-2">
                              <div className="text-sm font-bold text-slate-900">Gift Card</div>
                              <div className="text-[11px] text-slate-500">Lookup &amp; redeem</div>
                            </div>
                          </button>
                          ) : null}

                          {/* 2. Card */}
                          <button
                            type="button"
                            onClick={() => {
                              if (settings.tapSound) playPosSound("click", settings.soundVolume);
                              setPayMethod("card");
                            }}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                              payMethod === "card"
                                ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="h-8 w-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
                              <CreditCard className="h-5 w-5" />
                            </div>
                            <div className="mt-2">
                              <div className="text-sm font-bold text-slate-900">Card</div>
                              <div className="text-[11px] text-slate-500">Terminal</div>
                            </div>
                          </button>

                          {/* 3. Manual UPI — only when the UPI QR gateway is turned on */}
                          {hasManualUpi && (
                          <button
                            type="button"
                            onClick={() => {
                              if (settings.tapSound) playPosSound("click", settings.soundVolume);
                              setPayMethod("upi");
                            }}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                              payMethod === "upi"
                                ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="h-8 w-8 rounded-lg bg-emerald-100/60 text-emerald-600 flex items-center justify-center">
                              <Smartphone className="h-5 w-5" />
                            </div>
                            <div className="mt-2">
                              <div className="text-sm font-bold text-slate-900">UPI</div>
                              <div className="text-[11px] text-slate-500 leading-tight">Soundbox / standee — mark paid after guest pays</div>
                            </div>
                          </button>
                          )}

                          {/* 4. Other */}
                          <button
                            type="button"
                            onClick={() => {
                              if (settings.tapSound) playPosSound("click", settings.soundVolume);
                              setPayMethod("other");
                            }}
                            className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                              payMethod === "other"
                                ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/40"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <div className="h-8 w-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
                              <CircleDot className="h-5 w-5" />
                            </div>
                            <div className="mt-2">
                              <div className="text-sm font-bold text-slate-900">Other</div>
                              <div className="text-[11px] text-slate-500">Approved tender</div>
                            </div>
                          </button>

                          {/* 6. UPI QR (Dynamic QR modal trigger - Only shown if online gateway is active) */}
                          {hasDynamicQr && (
                            <button
                              type="button"
                              onClick={() => {
                                if (settings.tapSound) playPosSound("click", settings.soundVolume);
                                setPayMethod("upi_qr");
                                setUpiQrModalOpen(true);
                              }}
                              className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between cursor-pointer min-h-[92px] ${
                                payMethod === "upi_qr"
                                  ? "border-[#5f259f] ring-2 ring-[#5f259f]/20 bg-[#5f259f]/5"
                                  : "border-slate-200 bg-white hover:bg-slate-50"
                              }`}
                            >
                              <div className="h-8 w-8 rounded-lg bg-[#5f259f]/10 flex items-center justify-center p-1">
                                <img src="/logos/phonepe.svg" alt="PhonePe" className="h-full w-full object-contain" />
                              </div>
                              <div className="mt-2">
                                <div className="text-sm font-bold text-slate-900">UPI QR</div>
                                <div className="text-[11px] text-slate-500">Scan &amp; Pay</div>
                              </div>
                            </button>
                          )}
                        </div>

                        {/* Cash Tender Shortcuts */}
                        {payMethod === "cash" && (
                          <div className="mt-5 space-y-2">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">CASH TENDER</div>
                            <div className="grid grid-cols-3 gap-2">
                              <button
                                type="button"
                                onClick={() => setTenderRupees((totalDuePaise / 100).toFixed(2))}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition cursor-pointer"
                              >
                                Exact
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = Number(tenderRupees || totalDuePaise / 100);
                                  setTenderRupees(String(cur + 5));
                                }}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition cursor-pointer"
                              >
                                +5
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = Number(tenderRupees || totalDuePaise / 100);
                                  setTenderRupees(String(cur + 10));
                                }}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition cursor-pointer"
                              >
                                +10
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = Number(tenderRupees || totalDuePaise / 100);
                                  setTenderRupees(String(cur + 20));
                                }}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition cursor-pointer"
                              >
                                +20
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const cur = Number(tenderRupees || totalDuePaise / 100);
                                  setTenderRupees(String(cur + 50));
                                }}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition cursor-pointer"
                              >
                                +50
                              </button>
                              <button
                                type="button"
                                onClick={() => setTenderRupees("")}
                                className="h-10 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-500 hover:text-rose-600 transition cursor-pointer"
                              >
                                Clear
                              </button>
                            </div>
                            <div className="pt-2">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">RECEIVED</div>
                              <div className="relative">
                                <span className="absolute left-3.5 top-3.5 text-sm font-bold text-slate-400">₹</span>
                                <input
                                  value={tenderRupees}
                                  onChange={(e) => setTenderRupees(e.target.value.replace(/[^0-9.]/g, ""))}
                                  placeholder={(totalDuePaise / 100).toFixed(2)}
                                  className="num h-12 w-full rounded-xl border border-slate-200 pl-8 pr-4 text-base font-bold text-slate-900 outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600/30"
                                />
                              </div>
                              {Number(tenderRupees) * 100 > totalDuePaise ? (
                                <div className="mt-1.5 flex justify-between items-center px-1 text-xs font-bold text-emerald-600">
                                  <span>Change Due:</span>
                                  <span className="text-sm">{formatInr(Math.round(Number(tenderRupees) * 100) - totalDuePaise)}</span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        )}

                        {/* Gift Card Balance Lookup Panel */}
                        {payMethod === "gift_voucher" && (
                          <div className="mt-5 space-y-2.5 rounded-2xl border border-violet-200 bg-violet-50/50 p-3.5 dark:border-violet-900/70 dark:bg-violet-950/25">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                                Gift Card Lookup
                              </span>
                              {giftCardInfo ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700">
                                  {giftCardInfo.status}
                                </span>
                              ) : null}
                            </div>
                            <div className="flex gap-2">
                              <input
                                value={giftCardCode}
                                onChange={(e) => {
                                  setGiftCardCode(e.target.value.toUpperCase());
                                  setGiftCardError(null);
                                  setGiftCardInfo(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void lookupSingleGiftCard();
                                  }
                                }}
                                placeholder="GC-XXXX-XXXX"
                                className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 font-mono text-xs font-bold uppercase text-slate-900 outline-none focus:border-indigo-600"
                              />
                              <input
                                type="password"
                                value={giftCardPin}
                                onChange={(e) => setGiftCardPin(e.target.value.replace(/\s+/g, ""))}
                                placeholder={giftCardRequiresPin ? "PIN *" : "PIN (opt)"}
                                className={`h-10 w-24 rounded-xl border bg-white px-2.5 text-xs font-semibold text-slate-900 outline-none focus:border-indigo-600 ${
                                  giftCardRequiresPin ? "border-amber-400" : "border-slate-200"
                                }`}
                              />
                              <button
                                type="button"
                                disabled={giftCardChecking || !giftCardCode.trim()}
                                onClick={() => void lookupSingleGiftCard()}
                                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                              >
                                {giftCardChecking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                                Check Balance
                              </button>
                            </div>

                            {giftCardError ? (
                              <p className="text-xs font-semibold text-rose-600">{giftCardError}</p>
                            ) : null}

                            {giftCardInfo ? (
                              <div className="rounded-xl border border-emerald-200 bg-white p-3 text-xs space-y-1.5">
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-500">Available Balance</span>
                                  <span className="num text-base font-extrabold text-emerald-700">
                                    {formatInr(giftCardInfo.balance_paise)}
                                  </span>
                                </div>
                                {giftCardInfo.expires_at ? (
                                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                                    <span>Valid Until</span>
                                    <span className="font-semibold text-slate-700">
                                      {new Date(giftCardInfo.expires_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}
                                    </span>
                                  </div>
                                ) : null}
                                {giftCardInfo.balance_paise >= totalDuePaise ? (
                                  <p className="pt-1 text-[11px] font-semibold text-emerald-700">
                                    Covers full bill · Balance after redemption:{" "}
                                    {formatInr(giftCardInfo.balance_paise - totalDuePaise)}
                                  </p>
                                ) : (
                                  <div className="space-y-2 border-t border-slate-100 pt-2">
                                    <p className="text-[11px] font-semibold text-amber-700">
                                      Partial balance ({formatInr(giftCardInfo.balance_paise)}) · Remaining due:{" "}
                                      {formatInr(totalDuePaise - giftCardInfo.balance_paise)}
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const remPaise = Math.max(0, totalDuePaise - giftCardInfo.balance_paise);
                                        setIsSplitTender(true);
                                        setSplitPayments([
                                          {
                                            method: "gift_voucher",
                                            amountRupees: (giftCardInfo.balance_paise / 100).toFixed(2),
                                            giftCardCode: giftCardInfo.code,
                                            giftCardPin: giftCardPin.trim(),
                                            giftCardInfo,
                                            giftCardError: null,
                                          },
                                          {
                                            method: "cash",
                                            amountRupees: (remPaise / 100).toFixed(2),
                                          },
                                        ]);
                                      }}
                                      className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-bold text-white hover:bg-amber-600 cursor-pointer"
                                    >
                                      Apply {formatInr(giftCardInfo.balance_paise)} &amp; Split Remaining
                                    </button>
                                  </div>
                                )}
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    ) : (
                      /* Multi-Tender Split Billing Rows */
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-slate-700">Split Tenders</p>
                          <button
                            type="button"
                            onClick={() =>
                              setSplitPayments((prev) => [...prev, { method: "card", amountRupees: "" }])
                            }
                            className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-100 cursor-pointer"
                          >
                            + Add Tender Row
                          </button>
                        </div>

                        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                          {splitPayments.map((row, idx) => (
                            <div key={idx} className="space-y-2 rounded-lg border border-slate-200 bg-white p-2">
                              <div className="flex items-center gap-2">
                                <select
                                  value={row.method}
                                  onChange={(e) => {
                                    const m = e.target.value as
                                      | "cash"
                                      | "upi"
                                      | "card"
                                      | "gift_voucher"
                                      | "other";
                                    setSplitPayments((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, method: m } : item)),
                                    );
                                  }}
                                  className="h-9 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-semibold uppercase text-slate-700"
                                >
                                  <option value="cash">Cash</option>
                                  <option value="upi">UPI</option>
                                  <option value="card">Card</option>
                                  {giftVoucherEnabled ? <option value="gift_voucher">Gift Card</option> : null}
                                  <option value="other">Other</option>
                                </select>

                                <div className="relative flex-1">
                                  <span className="absolute left-2.5 top-2 text-xs font-semibold text-slate-400">₹</span>
                                  <input
                                    value={row.amountRupees}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setSplitPayments((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, amountRupees: val } : item)),
                                      );
                                    }}
                                    placeholder="0.00"
                                    className="num h-9 w-full rounded-md border border-slate-200 pl-6 pr-2 text-sm font-semibold text-slate-900 outline-none"
                                  />
                                </div>

                                <button
                                  type="button"
                                  title="Fill remaining balance into this tender"
                                  onClick={() => {
                                    const otherTotalPaise = splitPayments
                                      .filter((_, i) => i !== idx)
                                      .reduce((sum, p) => sum + Math.round((Number(p.amountRupees) || 0) * 100), 0);
                                    const rawRem = Math.max(0, totalDuePaise - otherTotalPaise);
                                    const cappedPaise =
                                      row.method === "gift_voucher" && row.giftCardInfo
                                        ? Math.min(rawRem, row.giftCardInfo.balance_paise)
                                        : rawRem;
                                    setSplitPayments((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, amountRupees: (cappedPaise / 100).toFixed(2) } : item,
                                      ),
                                    );
                                  }}
                                  className="h-9 px-2.5 rounded-md border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                                >
                                  Fill Balance
                                </button>

                                {splitPayments.length > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => setSplitPayments((prev) => prev.filter((_, i) => i !== idx))}
                                    className="h-9 w-8 grid place-items-center text-slate-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    &times;
                                  </button>
                                ) : null}
                              </div>

                              {row.method === "gift_voucher" ? (
                                <div className="space-y-1.5 border-t border-slate-100 pt-2">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      value={row.giftCardCode ?? ""}
                                      onChange={(e) => {
                                        const v = e.target.value.toUpperCase();
                                        setSplitPayments((prev) =>
                                          prev.map((item, i) =>
                                            i === idx
                                              ? { ...item, giftCardCode: v, giftCardInfo: null, giftCardError: null }
                                              : item,
                                          ),
                                        );
                                      }}
                                      placeholder="Gift Card Code"
                                      className="h-8 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 font-mono text-[11px] font-bold uppercase text-slate-900 outline-none focus:border-indigo-600"
                                    />
                                    <input
                                      type="password"
                                      value={row.giftCardPin ?? ""}
                                      onChange={(e) => {
                                        const v = e.target.value.replace(/\s+/g, "");
                                        setSplitPayments((prev) =>
                                          prev.map((item, i) => (i === idx ? { ...item, giftCardPin: v } : item)),
                                        );
                                      }}
                                      placeholder="PIN"
                                      className="h-8 w-20 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-semibold text-slate-900 outline-none focus:border-indigo-600"
                                    />
                                    <button
                                      type="button"
                                      disabled={Boolean(row.giftCardChecking) || !(row.giftCardCode ?? "").trim()}
                                      onClick={() => void lookupSplitGiftCard(idx)}
                                      className="h-8 rounded-md bg-indigo-600 px-2.5 text-[11px] font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                                    >
                                      {row.giftCardChecking ? "..." : "Check"}
                                    </button>
                                  </div>
                                  {row.giftCardError ? (
                                    <p className="text-[11px] font-semibold text-rose-600">{row.giftCardError}</p>
                                  ) : null}
                                  {row.giftCardInfo ? (
                                    <p className="text-[11px] font-semibold text-emerald-700">
                                      Verified · Balance: {formatInr(row.giftCardInfo.balance_paise)}
                                      {row.giftCardInfo.expires_at
                                        ? ` · Exp ${new Date(row.giftCardInfo.expires_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}`
                                        : ""}
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {receipt && receiptTone === "error" ? <p className="mt-3 text-xs font-medium text-rose-600">{receipt}</p> : null}

                    {/* Action Buttons */}
                    <div className="mt-6 flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setPanel(null)}
                        className="h-12 px-6 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid="complete-sale"
                        onClick={() => {
                          if (payMethod === "upi_qr") {
                            setUpiQrModalOpen(true);
                          } else {
                            void pay();
                          }
                        }}
                        className="flex-1 h-12 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-sm font-bold text-white shadow-md shadow-indigo-600/20 transition cursor-pointer flex items-center justify-center gap-2"
                      >
                        Complete payment
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {panel === "return" ? (
              <PosReturnPanel
                returnNumber={returnNumber}
                setReturnNumber={setReturnNumber}
                lastCreditNote={lastCreditNote}
                returnSale={returnSale}
                exchangeReturnQtys={exchangeReturnQtys}
                setExchangeReturnQtys={setExchangeReturnQtys}
                entries={entries}
                count={count}
                total={total}
                onFindInvoice={() => void findInvoice()}
                onPrintCreditNote={(cn) => printCreditNoteSlip(cn)}
                onReturnLine={(lineId) => void returnLine(lineId)}
                onExchangeBill={() => void exchangeBill()}
                onClosePanel={() => setPanel(null)}
              />
            ) : null}

            {panel === "settings" ? (
              <PosSettingsPanel
                settings={settings}
                setSettings={setSettings}
                updateSettings={updateSettings}
                scaleConfig={scaleConfig}
                setScaleConfig={setScaleConfig}
                setPayMethod={setPayMethod}
                isDark={isDark}
                onClosePanel={() => setPanel(null)}
              />
            ) : null}

            {panel === "today" ? (
              <div className="p-6">
                <h2 className="text-lg font-semibold">Today</h2>
                <p className="num mt-3 text-3xl font-semibold">{formatInr(todayPaise)}</p>
                <p className="mt-1 text-sm text-muted">Completed bills dated today, excluding voids.</p>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          WEIGHING STATION, WEIGHT PAD, VARIANT PICKER, PRINT STATUS & UPI QR
         ===================================================================== */}
      <PosScaleModal
        open={scaleModalOpen}
        onClose={() => setScaleModalOpen(false)}
        catalog={catalog}
        lines={lines}
        setLines={setLines}
        scaleQuery={scaleQuery}
        setScaleQuery={setScaleQuery}
        selectedScaleItemId={selectedScaleItemId}
        setSelectedScaleItemId={setSelectedScaleItemId}
        isScaleConnected={isScaleConnected}
        scaleStatusText={scaleStatusText}
        scaleSettingsOpen={scaleSettingsOpen}
        setScaleSettingsOpen={setScaleSettingsOpen}
        serialConfig={serialConfig}
        onUpdateSerialConfig={updateSerialConfig}
        onConnectScale={() => void connectScale()}
        scaleManual={scaleManual}
        setScaleManual={setScaleManual}
        liveWeightKg={liveWeightKg}
        onPrintScaleLabel={printScaleLabel}
        onShowNotice={showNotice}
      />

      <PosWeightPadModal
        weightItem={weightItem}
        weightInput={weightInput}
        setWeightInput={setWeightInput}
        weightUnit={weightUnit}
        setWeightUnit={setWeightUnit}
        isScaleConnected={isScaleConnected}
        liveWeightKg={liveWeightKg}
        onClose={() => setWeightItem(null)}
        onCommitWeight={commitWeight}
      />

      <PosVariantPickerModal
        group={variantModalGroup}
        selectedVariantId={selectedVariantId}
        setSelectedVariantId={setSelectedVariantId}
        variantQty={variantQty}
        setVariantQty={setVariantQty}
        lines={lines}
        isDark={isDark}
        onClose={() => setVariantModalGroup(null)}
        onAdd={(vid, qty, label) => {
          const ok = add(vid, qty);
          if (ok) {
            showNotice(`Added ${qty}x ${label} to ticket.`, "ok");
          }
          return ok;
        }}
      />

      <PosPrintStatusOverlays
        printStatus={printStatus}
        printFallbackPrompt={printFallbackPrompt}
        printFallbackSaleId={printFallbackSaleId}
        lastSaleId={lastSaleId}
        onDismissFallback={() => {
          setPrintFallbackPrompt(null);
          setPrintFallbackSaleId(null);
        }}
        onPrintInBrowser={(targetId) => void printSaleInBrowser(targetId)}
        onViewReceipt={(targetId) => void openPosReceipt(targetId)}
      />

      <PosUpiQrModal
        open={upiQrModalOpen}
        onClose={() => setUpiQrModalOpen(false)}
        posTempOrderRef={posTempOrderRef}
        totalDuePaise={totalDuePaise}
        qrTimerSeconds={qrTimerSeconds}
        posUpiQrUrl={posUpiQrUrl}
        upiQrError={upiQrError}
        storeUpiVpa={storeUpiVpa}
        storePayeeName={storePayeeName}
        storeName={storeName}
        onPrintQrSlip={printPosUpiQrSlip}
        onConfirmPayment={() => {
          setPayMethod("upi");
          setUpiQrModalOpen(false);
          void pay();
        }}
      />

      {/* Category, Brand & Branch Slide-In Drawer */}
      <PosPickerDrawer
        open={pickerDrawer !== null}
        kind={pickerDrawer ?? "category"}
        options={
          pickerDrawer === "brand"
            ? brands
            : pickerDrawer === "category"
              ? categories
              : undefined
        }
        richOptions={
          pickerDrawer === "branch"
            ? stores.map((st) => ({
                value: st.id,
                label: st.name,
                badge: st.code,
              }))
            : undefined
        }
        showAllOption={pickerDrawer !== "branch"}
        footerLink={
          pickerDrawer === "branch"
            ? { href: "/branches", label: "Manage branches →" }
            : undefined
        }
        value={
          pickerDrawer === "brand"
            ? brand
            : pickerDrawer === "branch"
              ? storeId ?? ""
              : category
        }
        onSelect={(next) => {
          if (pickerDrawer === "branch") {
            void switchBranch(next);
            return;
          }
          if (pickerDrawer === "brand") setBrand(next);
          else setCategory(next);
          setPage(1);
        }}
        onClose={() => setPickerDrawer(null)}
      />

      {/* On-Screen Receipt Modal matching Image 3 */}
      <PinVerificationModal
        open={posLocked || pinModal.open}
        blocking={posLocked}
        title={posLocked ? "POS Locked Due to Inactivity" : pinModal.title}
        description={
          posLocked
            ? "Enter the Web POS PIN (configured in POS Settings) to resume billing."
            : pinModal.description
        }
        error={pinModal.error}
        busy={pinModal.busy}
        onCancel={posLocked ? undefined : () => setPinModal((m) => ({ ...m, open: false, error: null }))}
        onSubmit={async (enteredPin) => {
          if (posLocked) {
            if (!storeId) return;
            setPinModal((m) => ({ ...m, busy: true, error: null }));
            const res = await fetch(`/api/v1/stores/${storeId}/pos/verify-pin`, {
              method: "POST",
              credentials: "include",
              headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
              body: JSON.stringify({ pin: enteredPin }),
            });
            if (res.ok) {
              setPosLocked(false);
              setPinModal((m) => ({ ...m, open: false, busy: false, error: null }));
            } else {
              const b = await res.json().catch(() => ({}));
              setPinModal((m) => ({ ...m, busy: false, error: b?.error?.message ?? "Incorrect POS PIN." }));
            }
            return;
          }
          const mode = pinModal.mode;
          const voidReason = pinModal.voidReason;
          setPinModal((m) => ({ ...m, open: false, error: null }));
          if (mode === "discount") {
            await pay(enteredPin);
          } else if (mode === "void") {
            await voidLast(enteredPin, voidReason);
          }
        }}
      />
      <ReceiptModal
        isOpen={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        data={activeReceipt}
        loading={loadingReceiptModal}
        paperWidth={printerLifecycle.paperWidth}
        orderType="In-Store"
      />

      {/* Kiosk QR Validation & Counter Handover Modal */}
      <PosKioskHandoverModal
        open={kioskQrModalOpen}
        onClose={() => setKioskQrModalOpen(false)}
        kioskQrInput={kioskQrInput}
        setKioskQrInput={setKioskQrInput}
        kioskQrBusy={kioskQrBusy}
        kioskQrResult={kioskQrResult}
        onValidate={(rawCode, opts) => void validateKioskPickupQr(rawCode, opts)}
        onPrintHandover={printKioskHandoverReceipt}
      />
      <PosReportsModal
        open={reportsModalOpen}
        onClose={() => setReportsModalOpen(false)}
        storeId={storeId || ""}
        storeName={stores.find((s) => s.id === storeId)?.name}
      />
      <CancelOrderModal
        target={cancelTarget}
        busy={cancelBusy}
        onClose={() => setCancelTarget(null)}
        onConfirm={confirmCancelPosOrder}
      />
    </div>
  );
}

export default function PosPage() {
  return (
    <PasswordGate>
      <PosScreen />
    </PasswordGate>
  );
}

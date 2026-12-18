"use client";

import { formatInr } from "@selfx/types";
import { Button, DatePicker, notify } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bike,
  Box,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Columns3,
  ExternalLink,
  FileText,
  Globe,
  Inbox,
  LayoutGrid,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  ShieldAlert,
  ShoppingBag,
  Store,
  Sun,
  Truck,
  User,
  Volume2,
  VolumeX,
  Warehouse,
  Wifi,
  WifiOff,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plainToken } from "../lib/plain-token";
import { checkAgentStatus } from "../lib/print-transport";
import { useSmartPoll } from "../lib/use-smart-poll";
import { PasswordGate } from "../password-gate";
import {
  ReassignLocationModal,
  RoutingDecisionModal,
  getRoutingSummary,
  type RoutingDecisionLog,
} from "../../components/routing-decision-modal";

// ============================================================================
// Types
// ============================================================================

type StoreLocation = {
  id: string;
  name: string;
  code?: string | null;
  city?: string | null;
  location_role?: string | null;
  warehouse_type?: string | null;
  show_kiosk_pickup?: boolean;
  settings?: {
    show_kiosk_pickup?: boolean;
    [key: string]: unknown;
  } | null;
};

type StaffProfile = {
  id?: string;
  name?: string;
  role?: string | null;
  is_super_admin?: boolean;
  is_location_scoped?: boolean;
  assigned_store_ids?: string[] | null;
  allowed_store_ids?: string[] | null;
  active_store_id?: string | null;
  branch_id?: string | null;
  permissions?: string[];
  logo_url?: string | null;
  logo_dark_url?: string | null;
  logo_width_px?: number | null;
  show_store_name_with_logo?: boolean | null;
  tenant?: { id: string; name: string } | null;
  store?: StoreLocation | null;
  stores?: StoreLocation[];
};

type WarehouseDeptTab = {
  id: string;
  name: string;
  counter_name: string;
  code?: string | null;
  printer_id?: string | null;
  backup_printer_id?: string | null;
  sort_order: number;
  is_active: boolean;
  is_default: boolean;
};

type PickStatus = "pending" | "picked" | "unavailable" | "substituted" | "damaged";

type OrderLine = {
  id?: string | null;
  line_id?: string | null;
  store_item_id?: string | null;
  sku?: string | null;
  bin_code?: string | null;
  rack_code?: string | null;
  name: string;
  qty: number;
  picked_qty?: number | null;
  pick_result?: PickStatus | string | null;
  substitute_item_id?: string | null;
  substitute_name?: string | null;
  pick_note?: string | null;
  unit_price_paise?: number;
  total_paise?: number;
  notes?: string | null;
  department_id?: string | null;
  department_name?: string | null;
  counter_name?: string | null;
  department_code?: string | null;
};

type DisplayOrder = {
  id: string;
  number: string;
  store_id?: string | null;
  store_name?: string | null;
  allocated_store_id?: string | null;
  allocated_store_name?: string | null;
  routing_decision_log?: RoutingDecisionLog | string | null;
  sale_id?: string | null;
  token_number?: number | null;
  display_token?: string | null;
  token_display?: string | null;
  status: string;
  packing_status?: string | null;
  channel: string;
  order_source?: string | null;
  fulfillment: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  address?: string | null;
  city?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  address_snapshot?: {
    order_source?: string | null;
    delivery_slot?: string | null;
    address?: string | null;
    address_line?: string | null;
    landmark?: string | null;
    city?: string | null;
    pincode?: string | null;
    [key: string]: unknown;
  } | null;
  order_notes?: string | null;
  delivery_slot?: string | null;
  delivery_promise_mode?: string | null;
  estimated_delivery_start_date?: string | null;
  estimated_delivery_date?: string | null;
  estimated_delivery_label?: string | null;
  estimated_delivery_note?: string | null;
  total_paise: number;
  payment_method?: string | null;
  payment_status?: string | null;
  delivery_status?: string | null;
  delivery_staff_id?: string | null;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  items_count?: number;
  departments?: { id: string; name: string; counter_name: string; code?: string | null }[];
  lines: OrderLine[];
  created_at: string;
  updated_at?: string | null;
  dispatched_at?: string | null;
  delivered_at?: string | null;
};

type DriverRow = {
  id: string;
  user_id?: string;
  name?: string;
  display_name?: string;
  phone?: string;
  vehicle?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  is_online?: boolean;
  active_orders_count?: number;
  delivered_count?: number;
};

type StorePrinterDepartmentRef = {
  id: string;
  name: string;
  counter_name: string;
  code?: string | null;
  is_active?: boolean;
};

type StorePrinter = {
  id: string;
  name: string;
  transport: string;
  driver: string;
  status: string;
  is_active?: boolean;
  is_default?: boolean;
  is_pos_receipt?: boolean;
  last_heartbeat_at?: string | null;
  last_printed_at?: string | null;
  assigned_departments?: StorePrinterDepartmentRef[];
  backup_departments?: StorePrinterDepartmentRef[];
};

type PrintJobMetadata = {
  sds_alert?: string | null;
  failover_from_printer_id?: string | null;
  failover_from_printer_name?: string | null;
  failover_reason?: string | null;
  failover_to_printer_id?: string | null;
  department_name?: string | null;
  [key: string]: unknown;
};

type PrintJobCommandPlan = {
  metadata?: PrintJobMetadata | null;
  [key: string]: unknown;
};

type PrintJobRow = {
  id: string;
  kind: string;
  order_id?: string | null;
  sale_id?: string | null;
  printer_id?: string | null;
  status: string;
  purpose?: string | null;
  failure_reason?: string | null;
  created_at: string;
  command_plan?: PrintJobCommandPlan | string | null;
};

type FailoverJobMeta = {
  jobId: string;
  message: string;
  fromPrinterName: string | null;
  toPrinterId: string | null;
  reason: string | null;
  createdAt: string;
};

type FailoverAlertGroup = {
  key: string;
  jobIds: string[];
  message: string;
  fromPrinterName: string | null;
  toPrinterId: string | null;
  reason: string | null;
  createdAt: string;
};

type CatalogSearchItem = {
  id: string;
  name: string;
  sku?: string | null;
  selling_price_paise?: number;
  on_hand?: number | null;
};

type FulfillmentColumn = "incoming" | "packing" | "ready" | "dispatched";
type QuickFilter = "all" | "prepaid" | "cod" | "urgent";
type ChannelScope = "all" | "online" | "kiosk";

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const FAILOVER_ALERT_WINDOW_MS = 30 * 60 * 1000;
const REJECT_PRESETS = [
  "Items out of stock",
  "Outside delivery service area",
  "Store / warehouse closing soon",
  "Unable to verify customer details",
  "Duplicate order",
];

// ============================================================================
// Pure Helpers
// ============================================================================

function readCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function hasPermission(permissions: string[], key: string, isSuperAdmin = false): boolean {
  if (isSuperAdmin) return true;
  return permissions.includes("*") || permissions.includes(key);
}

function isWarehouseLocation(loc?: StoreLocation | null): boolean {
  if (!loc?.location_role) return false;
  return loc.location_role.toLowerCase() !== "store";
}

function isKioskOrder(order: DisplayOrder): boolean {
  return (
    order.channel === "kiosk" ||
    order.order_source === "kiosk" ||
    order.address_snapshot?.order_source === "kiosk"
  );
}

function isCounterOrder(order: DisplayOrder): boolean {
  return order.channel === "counter" || order.fulfillment === "counter";
}

function isCodOrder(order: DisplayOrder): boolean {
  const method = (order.payment_method || "").toLowerCase();
  return method === "cod" || method === "cash" || method === "pay_at_store" || method === "cash_on_delivery";
}

function isPrepaidPaid(order: DisplayOrder): boolean {
  if (isCodOrder(order)) return false;
  const status = (order.payment_status || "").toLowerCase();
  return status === "paid" || status === "captured" || status === "settled";
}

function resolveOrderColumn(order: DisplayOrder): FulfillmentColumn | "ignored" {
  const s = (order.status || "").toLowerCase();
  if (["voided", "cancelled", "rejected", "awaiting_payment", "draft"].includes(s)) {
    return "ignored";
  }
  if (s === "placed" || s === "accepted") return "incoming";
  if (s === "packing") return "packing";
  if (s === "ready" || s === "ready_for_pickup" || s === "partner_assigned") return "ready";
  if (s === "out_for_delivery" || s === "arrived" || s === "delivered" || s === "picked_up" || s === "completed") {
    return "dispatched";
  }
  return "ignored";
}

function elapsedMinutesSince(iso?: string | null): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / 60000));
}

function isWithinHours(iso?: string | null, windowMs = TWELVE_HOURS_MS): boolean {
  if (!iso) return true;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return true;
  return Date.now() - ms <= windowMs;
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatFrozenTimestamp(order: DisplayOrder): string {
  const s = (order.status || "").toLowerCase();
  const rawTs = order.delivered_at || order.dispatched_at || order.updated_at || order.created_at;
  const d = rawTs ? new Date(rawTs) : null;
  const timeStr =
    d && !Number.isNaN(d.getTime())
      ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })
      : "";
  if (s === "delivered") return timeStr ? `Delivered at ${timeStr}` : "Delivered";
  if (s === "picked_up" || s === "completed") return timeStr ? `Picked up at ${timeStr}` : "Picked up";
  if (s === "arrived") return timeStr ? `Arrived at ${timeStr}` : "Arrived";
  return timeStr ? `Dispatched at ${timeStr}` : "Dispatched";
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "Never";
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function buildAddressSnippet(order: DisplayOrder): string {
  const parts = [
    order.address || order.address_snapshot?.address || order.address_snapshot?.address_line,
    order.landmark || order.address_snapshot?.landmark,
    order.city || order.address_snapshot?.city,
    order.pincode || order.address_snapshot?.pincode,
  ]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.join(", ");
}

function formatPromiseLabel(order: DisplayOrder): { label: string; isExpress: boolean } {
  if (order.delivery_slot) {
    return { label: order.delivery_slot, isExpress: false };
  }
  if (order.estimated_delivery_label) {
    return { label: order.estimated_delivery_label, isExpress: false };
  }
  if (order.estimated_delivery_date) {
    return { label: `Est: ${formatShortDate(order.estimated_delivery_date)}`, isExpress: false };
  }
  if (isKioskOrder(order)) {
    return { label: "Kiosk Pickup", isExpress: true };
  }
  if (order.fulfillment === "pickup") {
    return { label: "Store Pickup", isExpress: false };
  }
  if ((order.delivery_promise_mode || "").toLowerCase() === "minutes") {
    return { label: "Express", isExpress: true };
  }
  return { label: "Standard Delivery", isExpress: false };
}

function orderMatchesDepartment(order: DisplayOrder, deptId: string): boolean {
  if (!deptId || deptId === "all") return true;
  if ((order.lines || []).some((l) => l.department_id === deptId)) return true;
  return (order.departments || []).some((d) => d.id === deptId);
}

function formatPrintPurpose(job: PrintJobRow): string {
  const p = (job.purpose || job.kind || "receipt").toLowerCase();
  if (p === "store_copy" || p === "packing_slip") return "Packing Slip";
  if (p === "customer_receipt") return "Customer Invoice";
  if (p === "reprint") return "Reprint Slip";
  if (p === "test") return "Test Print";
  if (p === "label") return "Shelf Label";
  return p.replaceAll("_", " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

function extractJobFailoverMeta(job: PrintJobRow): FailoverJobMeta | null {
  let plan: PrintJobCommandPlan | null = null;
  if (job.command_plan && typeof job.command_plan === "object") {
    plan = job.command_plan;
  } else if (typeof job.command_plan === "string") {
    try {
      const parsed = JSON.parse(job.command_plan);
      if (parsed && typeof parsed === "object") plan = parsed as PrintJobCommandPlan;
    } catch {
      plan = null;
    }
  }
  const meta = plan?.metadata;
  if (!meta || typeof meta !== "object") return null;

  const sdsAlert = typeof meta.sds_alert === "string" ? meta.sds_alert.trim() : "";
  const fromPrinterName =
    typeof meta.failover_from_printer_name === "string" && meta.failover_from_printer_name.trim()
      ? meta.failover_from_printer_name.trim()
      : null;

  if (!sdsAlert && !fromPrinterName) return null;

  const toPrinterId =
    typeof meta.failover_to_printer_id === "string" && meta.failover_to_printer_id.trim()
      ? meta.failover_to_printer_id.trim()
      : job.printer_id || null;
  const reason = typeof meta.failover_reason === "string" && meta.failover_reason.trim() ? meta.failover_reason.trim() : null;
  const message =
    sdsAlert ||
    `${fromPrinterName} offline — rerouted to backup printer`;

  return {
    jobId: job.id,
    message,
    fromPrinterName,
    toPrinterId,
    reason,
    createdAt: job.created_at,
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// ============================================================================
// Page Entrypoint
// ============================================================================

export default function StoreDisplayPage() {
  return (
    <PasswordGate>
      <StoreDisplayContent />
    </PasswordGate>
  );
}

// ============================================================================
// Main Fulfillment Display Board
// ============================================================================

function StoreDisplayContent() {
  // Auth & location state
  const [authState, setAuthState] = useState<"loading" | "authorized" | "denied" | "unauthenticated">("loading");
  const [permissions, setPermissions] = useState<string[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isLocationScoped, setIsLocationScoped] = useState(false);
  const [availableStores, setAvailableStores] = useState<StoreLocation[]>([]);
  const [storeId, setStoreId] = useState<string>("");
  const [tenantBrandName, setTenantBrandName] = useState<string>("");
  const [storeLogoUrl, setStoreLogoUrl] = useState<string>("");
  const [storeDarkLogoUrl, setStoreDarkLogoUrl] = useState<string>("");
  const [logoWidthPx, setLogoWidthPx] = useState<number>(40);
  const [showStoreNameWithLogo, setShowStoreNameWithLogo] = useState<boolean>(true);
  const [apiShowKioskPickup, setApiShowKioskPickup] = useState<boolean>(false);

  // Orders & metadata state
  const [orders, setOrders] = useState<DisplayOrder[]>([]);
  const [warehouseDepts, setWarehouseDepts] = useState<WarehouseDeptTab[]>([]);
  const [printers, setPrinters] = useState<StorePrinter[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJobRow[]>([]);
  const [loadingOrders, setLoadingOrders] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastSync, setLastSync] = useState<Date>(new Date());
  const [currentTime, setCurrentTime] = useState<string>("");

  // Filters & view state
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [viewMode, setViewMode] = useState<"columns" | "grid">("columns");
  const [search, setSearch] = useState<string>("");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [channelScope, setChannelScope] = useState<ChannelScope>("all");
  const [stageFilter, setStageFilter] = useState<"all" | FulfillmentColumn>("all");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [showOlder, setShowOlder] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [browserFallbackAutoPrint, setBrowserFallbackAutoPrint] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Action busy states & modals / drawers
  const [busyOrderIds, setBusyOrderIds] = useState<Record<string, boolean>>({});
  const [pickingLineKeys, setPickingLineKeys] = useState<Record<string, boolean>>({});
  const [printerDrawerOpen, setPrinterDrawerOpen] = useState<boolean>(false);
  const [loadingPrintJobs, setLoadingPrintJobs] = useState<boolean>(false);
  const [testingPrinterId, setTestingPrinterId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [dismissedFailoverIds, setDismissedFailoverIds] = useState<Record<string, boolean>>({});

  // Estimated Delivery Modal
  const [estModalOrder, setEstModalOrder] = useState<DisplayOrder | null>(null);
  const [estDateValue, setEstDateValue] = useState<string>("");
  const [estNoteValue, setEstNoteValue] = useState<string>("");
  const [estNotifyCustomer, setEstNotifyCustomer] = useState<boolean>(true);
  const [savingEstDelivery, setSavingEstDelivery] = useState<boolean>(false);

  // Reject Order Modal
  const [rejectModalOrder, setRejectModalOrder] = useState<DisplayOrder | null>(null);
  const [rejectReason, setRejectReason] = useState<string>(REJECT_PRESETS[0]);
  const [rejectSubmitting, setRejectSubmitting] = useState<boolean>(false);

  // Line OOS / Substitution Modal
  const [pickExceptionTarget, setPickExceptionTarget] = useState<{
    order: DisplayOrder;
    line: OrderLine;
    lineIndex: number;
  } | null>(null);
  const [pickExceptionMode, setPickExceptionMode] = useState<"unavailable" | "substituted" | "damaged">("unavailable");
  const [substituteName, setSubstituteName] = useState<string>("");
  const [substituteItemId, setSubstituteItemId] = useState<string | null>(null);
  const [pickExceptionNote, setPickExceptionNote] = useState<string>("");
  const [subCatalogQuery, setSubCatalogQuery] = useState<string>("");
  const [subCatalogResults, setSubCatalogResults] = useState<CatalogSearchItem[]>([]);
  const [subCatalogLoading, setSubCatalogLoading] = useState<boolean>(false);
  const [pickExceptionSubmitting, setPickExceptionSubmitting] = useState<boolean>(false);

  // Assign Driver Modal
  const [driverModalOrder, setDriverModalOrder] = useState<DisplayOrder | null>(null);
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [driversLoading, setDriversLoading] = useState<boolean>(false);
  const [driverSearch, setDriverSearch] = useState<string>("");
  const [assigningDriverId, setAssigningDriverId] = useState<string | null>(null);

  // Routing Decision & Reassign Location Modals
  const [routingModalOrder, setRoutingModalOrder] = useState<DisplayOrder | null>(null);
  const [reassignModalOrder, setReassignModalOrder] = useState<DisplayOrder | null>(null);

  // Refs for stable callbacks
  const storeIdRef = useRef<string>("");
  const soundEnabledRef = useRef<boolean>(true);
  const browserFallbackRef = useRef<boolean>(false);
  const printersRef = useRef<StorePrinter[]>([]);
  const metaLoadedAtRef = useRef(0);
  const metaLoadedForRef = useRef<string>("");
  const previousOrderIdsRef = useRef<Set<string>>(new Set());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const resolvedLineIdsRef = useRef<Record<string, Record<number, string>>>({});

  useEffect(() => {
    storeIdRef.current = storeId;
  }, [storeId]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    browserFallbackRef.current = browserFallbackAutoPrint;
  }, [browserFallbackAutoPrint]);

  useEffect(() => {
    printersRef.current = printers;
  }, [printers]);

  // Derived permissions
  const canManageOrders = useMemo(
    () => hasPermission(permissions, "orders.manage", isSuperAdmin) || hasPermission(permissions, "pos.sell", isSuperAdmin),
    [permissions, isSuperAdmin],
  );
  const canPickLines = useMemo(
    () =>
      hasPermission(permissions, "orders.pick", isSuperAdmin) ||
      hasPermission(permissions, "orders.manage", isSuperAdmin) ||
      hasPermission(permissions, "pos.sell", isSuperAdmin),
    [permissions, isSuperAdmin],
  );
  const canDispatch = useMemo(
    () =>
      hasPermission(permissions, "delivery.dispatch", isSuperAdmin) ||
      hasPermission(permissions, "orders.manage", isSuperAdmin) ||
      hasPermission(permissions, "storefront.manage", isSuperAdmin),
    [permissions, isSuperAdmin],
  );
  const canManagePrinters = useMemo(
    () => hasPermission(permissions, "settings.printer", isSuperAdmin),
    [permissions, isSuperAdmin],
  );
  const canUsePos = useMemo(
    () => hasPermission(permissions, "pos.sell", isSuperAdmin),
    [permissions, isSuperAdmin],
  );

  const activeStore = useMemo(
    () => availableStores.find((s) => s.id === storeId) ?? availableStores[0] ?? null,
    [availableStores, storeId],
  );
  const isWarehouseHub = useMemo(() => isWarehouseLocation(activeStore), [activeStore]);
  const kioskPickupEnabled = useMemo(() => {
    if (isWarehouseHub) return false;
    return Boolean(
      apiShowKioskPickup ||
        activeStore?.show_kiosk_pickup === true ||
        activeStore?.settings?.show_kiosk_pickup === true,
    );
  }, [isWarehouseHub, apiShowKioskPickup, activeStore]);

  // Reset channel scope if kiosk mode turns off or switching to warehouse
  useEffect(() => {
    if (!kioskPickupEnabled && channelScope !== "all") {
      setChannelScope("all");
    }
  }, [kioskPickupEnabled, channelScope]);

  // ============================================================================
  // Audio Chimes
  // ============================================================================

  const playNewOrderChime = useCallback(() => {
    if (!soundEnabledRef.current || typeof window === "undefined") return;
    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      if (ctx.state === "suspended") void ctx.resume();

      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = "sine";
      osc1.frequency.setValueAtTime(587.33, now);
      osc1.frequency.exponentialRampToValueAtTime(880, now + 0.14);

      osc2.type = "sine";
      osc2.frequency.setValueAtTime(880, now + 0.14);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc1.stop(now + 0.18);
      osc2.start(now + 0.16);
      osc2.stop(now + 0.62);
    } catch {
      // Ignore browser autoplay restrictions until user interaction
    }
  }, []);

  const playTransitionChime = useCallback(() => {
    if (!soundEnabledRef.current || typeof window === "undefined") return;
    try {
      if (!audioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      if (ctx.state === "suspended") void ctx.resume();

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.06);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.16);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.24);
    } catch {
      // Ignore audio policy errors
    }
  }, []);

  const notifySyncChannel = useCallback(() => {
    try {
      broadcastRef.current?.postMessage({ type: "orders_updated", store_id: storeIdRef.current, at: Date.now() });
    } catch {
      // Ignore broadcast errors
    }
  }, []);

  // ============================================================================
  // Preferences Initialization (Theme, Sound, Browser Auto-Print, Fullscreen, Clock)
  // ============================================================================

  useEffect(() => {
    if (typeof window === "undefined") return;
    const savedTheme =
      window.localStorage.getItem("selfx_kds_theme") ||
      window.localStorage.getItem("selfx-console-theme") ||
      document.documentElement.dataset.theme;
    if (savedTheme === "dark" || savedTheme === "light") {
      setTheme(savedTheme);
    }
    const savedSound = window.localStorage.getItem("selfx_sds_sound");
    if (savedSound !== null) {
      const enabled = savedSound !== "0";
      setSoundEnabled(enabled);
      soundEnabledRef.current = enabled;
    }
    const savedAutoPrint = window.localStorage.getItem("selfx_sds_autoprint") === "1";
    setBrowserFallbackAutoPrint(savedAutoPrint);
    browserFallbackRef.current = savedAutoPrint;

    const sp = new URLSearchParams(window.location.search);
    const qDept = sp.get("department");
    if (qDept) setDepartmentFilter(qDept);

    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const updateClock = () => {
      setCurrentTime(
        new Date().toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        }),
      );
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    try {
      window.localStorage.setItem("selfx_kds_theme", next);
      document.documentElement.dataset.theme = next;
      document.documentElement.classList.toggle("dark", next === "dark");
    } catch {}
  };

  const toggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    soundEnabledRef.current = next;
    try {
      window.localStorage.setItem("selfx_sds_sound", next ? "1" : "0");
    } catch {}
  };

  const toggleBrowserFallbackAutoPrint = () => {
    const next = !browserFallbackAutoPrint;
    setBrowserFallbackAutoPrint(next);
    browserFallbackRef.current = next;
    try {
      window.localStorage.setItem("selfx_sds_autoprint", next ? "1" : "0");
    } catch {}
    notify.info(
      next
        ? "Local Browser Print Fallback enabled for workstations without a cloud printer."
        : "Local Browser Print Fallback disabled.",
    );
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      void document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  // ============================================================================
  // Browser 80mm Fallback Print Renderer (Used ONLY when 0 printers registered)
  // ============================================================================

  const openBrowserPrintSlip = useCallback(
    (order: DisplayOrder, copyType: "store_copy" | "customer_receipt") => {
      if (typeof window === "undefined") return;
      const popup = window.open("", "_blank", "width=380,height=660");
      if (!popup) {
        notify.warn("Pop-up blocked. Please allow pop-ups to print from this browser.");
        return;
      }

      const activeDept =
        copyType === "store_copy" && departmentFilter !== "all"
          ? warehouseDepts.find((d) => d.id === departmentFilter) ?? null
          : null;
      const slipLines = activeDept
        ? (order.lines || []).filter((l) => l.department_id === activeDept.id)
        : (order.lines || []);
      const token = plainToken(order.token_number, order.token_display || order.display_token);
      const isInvoice = copyType === "customer_receipt";
      const headerStoreName =
        (isInvoice ? order.store_name : activeStore?.name || order.store_name) ||
        tenantBrandName ||
        "Retail Store";
      const addressStr = buildAddressSnippet(order);
      const paymentLabel = isCodOrder(order)
        ? `COD · COLLECT ${formatInr(order.total_paise || 0)}`
        : isPrepaidPaid(order)
          ? "PREPAID · PAID"
          : (order.payment_method || "ONLINE").toUpperCase();

      const rowsHtml = slipLines
        .map((line) => {
          const binTag = line.bin_code || line.rack_code ? ` [BIN: ${escapeHtml(String(line.bin_code || line.rack_code))}]` : "";
          const skuTag = line.sku ? `SKU: ${escapeHtml(line.sku)}` : "";
          const deptTag = !activeDept && line.counter_name ? `[${escapeHtml(line.counter_name)}]` : "";
          const metaParts = [skuTag, deptTag].filter(Boolean).join(" · ");
          const priceCell = isInvoice
            ? `<td style="padding:6px 0;border-bottom:1px dashed #94a3b8;text-align:right;vertical-align:top;font-size:12px;font-weight:700;white-space:nowrap">${escapeHtml(formatInr(line.total_paise ?? Math.round((line.unit_price_paise || 0) * line.qty)))}</td>`
            : "";
          return `<tr>
            <td style="padding:6px 4px 6px 0;border-bottom:1px dashed #94a3b8;vertical-align:top;font-size:12.5px;font-weight:700">
              ${!isInvoice ? '<span style="display:inline-block;width:11px;height:11px;border:1.5px solid #0f172a;margin-right:6px;vertical-align:middle"></span>' : ""}
              ${escapeHtml(String(line.qty))} × ${escapeHtml(line.name)}${binTag}
              ${metaParts ? `<div style="font-size:10px;font-weight:600;color:#475569;margin-top:2px;margin-left:${isInvoice ? "0" : "18px"}">${metaParts}</div>` : ""}
              ${line.notes ? `<div style="font-size:10.5px;font-weight:500;color:#475569;margin-left:${isInvoice ? "0" : "18px"}">Note: ${escapeHtml(line.notes)}</div>` : ""}
            </td>
            ${priceCell}
          </tr>`;
        })
        .join("");

      const bannerTitle = isInvoice
        ? "CUSTOMER INVOICE / RECEIPT"
        : activeDept
          ? `${activeDept.counter_name.toUpperCase()} · PACKING SLIP`
          : "WAREHOUSE PACKING SLIP";

      popup.document.write(`<!doctype html>
<html>
<head>
  <title>${escapeHtml(bannerTitle)} - ${escapeHtml(order.number)}</title>
  <style>
    @page { margin: 3mm; }
    body { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; width: 74mm; margin: 0 auto; color: #0f172a; line-height: 1.35; }
  </style>
</head>
<body>
  <div style="text-align:center;border-bottom:2px solid #0f172a;padding-bottom:6px;margin-bottom:6px">
    ${storeLogoUrl ? `<img src="${escapeHtml(storeLogoUrl)}" alt="" style="max-height:28px;max-width:120px;object-fit:contain;margin:0 auto 4px;display:block"/>` : ""}
    <div style="font-size:11px;font-weight:800;text-transform:uppercase">${escapeHtml(headerStoreName)}</div>
    <div style="display:inline-block;background:#0f172a;color:#fff;font-size:10.5px;font-weight:800;padding:2px 8px;margin-top:3px;letter-spacing:0.6px">${escapeHtml(bannerTitle)}</div>
    ${token ? `<div style="font-size:20px;font-weight:900;margin:4px 0">TOKEN #${escapeHtml(token)}</div>` : ""}
    <div style="font-size:12px;font-weight:800;margin-top:2px">${escapeHtml(order.number)}</div>
    <div style="font-size:10px">${escapeHtml(paymentLabel)} · ${escapeHtml(new Date(order.created_at).toLocaleString("en-IN"))}</div>
  </div>
  ${
    order.customer_name || order.customer_phone || addressStr
      ? `<div style="border-bottom:1px dashed #94a3b8;padding:4px 0 6px;margin-bottom:6px;font-size:11px">
          <div style="font-weight:700">${escapeHtml(order.customer_name || "Customer")}${order.customer_phone ? ` · ${escapeHtml(order.customer_phone)}` : ""}</div>
          ${addressStr ? `<div style="color:#334155;margin-top:2px">${escapeHtml(addressStr)}</div>` : ""}
        </div>`
      : ""
  }
  ${order.order_notes ? `<div style="border:1px solid #0f172a;padding:4px 6px;font-size:10.5px;font-weight:700;margin-bottom:6px">INSTRUCTIONS: ${escapeHtml(order.order_notes)}</div>` : ""}
  <table style="width:100%;border-collapse:collapse">${rowsHtml}</table>
  <div style="border-top:2px solid #0f172a;margin-top:8px;padding-top:5px;display:flex;justify-content:space-between;font-size:12px;font-weight:800">
    <span>ITEMS: ${escapeHtml(String(slipLines.reduce((acc, r) => acc + Number(r.qty || 0), 0)))}</span>
    <span>${escapeHtml(formatInr(order.total_paise || 0))}</span>
  </div>
  <div style="text-align:center;font-size:9.5px;color:#475569;margin-top:8px">
    ${isInvoice ? "Thank you for shopping with us" : "Internal Fulfillment Packing Slip · Not a Tax Invoice"}
  </div>
  <script>window.onload=function(){window.focus();window.print();}</script>
</body>
</html>`);
      popup.document.close();
    },
    [activeStore, departmentFilter, storeLogoUrl, tenantBrandName, warehouseDepts],
  );

  // ============================================================================
  // Print Jobs Loader (Drawer + Background Failover Alert Polling)
  // ============================================================================

  const loadPrintJobs = useCallback(async (targetStoreId?: string, opts?: { silent?: boolean }) => {
    const active = targetStoreId || storeIdRef.current;
    if (!active) return;
    if (!opts?.silent) setLoadingPrintJobs(true);
    try {
      const headers = { Accept: "application/json" };
      const baseRes = await fetch(
        `/api/v1/print-jobs?store_id=${encodeURIComponent(active)}&limit=10`,
        { credentials: "include", headers },
      );
      let combined: PrintJobRow[] = [];
      if (baseRes.ok) {
        const body = (await baseRes.json()) as { data?: PrintJobRow[] };
        combined = Array.isArray(body?.data) ? body.data : [];
      }

      // If default index only returned queued/pending jobs, also fetch recent printed & failed jobs
      const hasCompletedOrFailed = combined.some((j) => j.status === "printed" || j.status === "failed");
      if (!hasCompletedOrFailed) {
        const [printedRes, failedRes] = await Promise.all([
          fetch(`/api/v1/print-jobs?store_id=${encodeURIComponent(active)}&status=printed&limit=6`, {
            credentials: "include",
            headers,
          }).catch(() => null),
          fetch(`/api/v1/print-jobs?store_id=${encodeURIComponent(active)}&status=failed&limit=6`, {
            credentials: "include",
            headers,
          }).catch(() => null),
        ]);
        if (printedRes && printedRes.ok) {
          const b = (await printedRes.json()) as { data?: PrintJobRow[] };
          if (Array.isArray(b?.data)) combined = [...combined, ...b.data];
        }
        if (failedRes && failedRes.ok) {
          const b = (await failedRes.json()) as { data?: PrintJobRow[] };
          if (Array.isArray(b?.data)) combined = [...combined, ...b.data];
        }
      }

      const dedup = new Map<string, PrintJobRow>();
      for (const job of combined) {
        if (job?.id) dedup.set(job.id, job);
      }
      const sorted = [...dedup.values()]
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .slice(0, 10);

      if (active === storeIdRef.current) {
        setPrintJobs(sorted);
      }
    } catch {
      // Non-blocking
    } finally {
      if (!opts?.silent) setLoadingPrintJobs(false);
    }
  }, []);

  // ============================================================================
  // Card Print Action (Cloud Printer First -> Browser Fallback ONLY if 0 Printers)
  // ============================================================================

  const handlePrintOrder = useCallback(
    async (order: DisplayOrder, mode: "store_copy" | "customer_receipt" | "a4_pdf") => {
      if (mode === "a4_pdf") {
        if (!order.sale_id) {
          notify.info("A4 Tax Invoice PDF will be available once this order is invoiced.");
          return;
        }
        window.open(`/api/v1/sales/${encodeURIComponent(order.sale_id)}/invoice-pdf`, "_blank", "noopener,noreferrer");
        return;
      }

      const activeStoreId = storeIdRef.current;
      const registeredPrinters = printersRef.current;

      // Always dispatch to the location's cloud printer whenever >= 1 printer is registered (works from any tablet!)
      if (registeredPrinters.length > 0 && activeStoreId) {
        try {
          const res = await fetch("/api/v1/print-jobs", {
            method: "POST",
            credentials: "include",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              "X-XSRF-TOKEN": readCsrf(),
            },
            body: JSON.stringify({
              kind: "receipt",
              order_id: order.id,
              store_id: activeStoreId,
              copy_type: mode,
              purpose: "reprint",
              ...(mode === "store_copy" && departmentFilter !== "all" ? { department_id: departmentFilter } : {}),
            }),
          });
          if (res.ok) {
            notify.ok(
              mode === "store_copy"
                ? `Packing slip queued to cloud printer for ${order.number}`
                : `Customer invoice queued to cloud printer for ${order.number}`,
            );
            if (printerDrawerOpen) void loadPrintJobs(activeStoreId);
            return;
          }
          const errBody = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
          notify.error(errBody?.error?.message || errBody?.message || "Could not queue print job.");
          return;
        } catch {
          notify.error("Network error dispatching print job.");
          return;
        }
      }

      // Zero printers configured for this location -> clean 80mm browser print fallback
      openBrowserPrintSlip(order, mode);
    },
    [departmentFilter, loadPrintJobs, openBrowserPrintSlip, printerDrawerOpen],
  );

  // ============================================================================
  // Core Data Loader (Orders + Departments + Printers — NEVER sends ?department_id=)
  // ============================================================================

  const loadBoardData = useCallback(
    async (options?: { manual?: boolean; overrideStoreId?: string; signal?: AbortSignal }) => {
      const targetStore = options?.overrideStoreId ?? storeIdRef.current;
      if (!targetStore) return;
      if (options?.manual) setRefreshing(true);

      try {
        const headers = { Accept: "application/json" };
        const ordersUrl = `/api/v1/orders?context=store_display&store_id=${encodeURIComponent(targetStore)}`;
        const printersUrl = `/api/v1/printers?store_id=${encodeURIComponent(targetStore)}`;
        const deptsUrl = `/api/v1/stores/${encodeURIComponent(targetStore)}/warehouse/departments`;

        // Orders refresh every poll; printers & departments change rarely → refresh at most every 30s
        // (or immediately on manual refresh / location switch) to keep API traffic light.
        const nowMs = Date.now();
        const metaStale =
          Boolean(options?.manual) ||
          Boolean(options?.overrideStoreId) ||
          metaLoadedForRef.current !== targetStore ||
          nowMs - metaLoadedAtRef.current >= 30_000;
        if (metaStale) {
          metaLoadedAtRef.current = nowMs;
          metaLoadedForRef.current = targetStore;
        }

        const [ordersRes, printersRes, deptsRes] = await Promise.all([
          fetch(ordersUrl, { credentials: "include", headers, signal: options?.signal }),
          metaStale
            ? fetch(printersUrl, { credentials: "include", headers, signal: options?.signal }).catch(() => null)
            : Promise.resolve(null),
          metaStale
            ? fetch(deptsUrl, { credentials: "include", headers, signal: options?.signal }).catch(() => null)
            : Promise.resolve(null),
        ]);

        // Discard stale response if user already switched locations
        if (targetStore !== storeIdRef.current) return;

        if (printersRes && printersRes.ok) {
          const pBody = (await printersRes.json()) as { data?: StorePrinter[] };
          const pList = Array.isArray(pBody?.data) ? pBody.data : [];
          setPrinters(pList);
          printersRef.current = pList;
        }

        if (metaStale) {
          void loadPrintJobsRef.current(targetStore, { silent: true });
        }

        if (deptsRes && deptsRes.ok) {
          const dBody = (await deptsRes.json()) as { data?: { departments?: WarehouseDeptTab[] } };
          const dList = (dBody?.data?.departments ?? []).filter((d) => d.is_active);
          setWarehouseDepts(dList);
          setDepartmentFilter((curr) => (curr !== "all" && !dList.some((d) => d.id === curr) ? "all" : curr));
        }

        if (ordersRes.ok) {
          const body = (await ordersRes.json()) as {
            data?: DisplayOrder[] | { orders?: DisplayOrder[]; show_kiosk_pickup?: boolean };
            meta?: { show_kiosk_pickup?: boolean };
            show_kiosk_pickup?: boolean;
          };

          const rawOrders: DisplayOrder[] = Array.isArray(body?.data)
            ? body.data
            : Array.isArray(body?.data?.orders)
              ? body.data.orders
              : [];

          const kioskFlag =
            body?.meta?.show_kiosk_pickup ??
            body?.show_kiosk_pickup ??
            (!Array.isArray(body?.data) ? body?.data?.show_kiosk_pickup : undefined);
          if (typeof kioskFlag === "boolean") {
            setApiShowKioskPickup(kioskFlag);
          }

          // Strictly strip POS Counter orders client-side as well
          const onlineBoardOrders = rawOrders.filter((o) => !isCounterOrder(o));
          setOrders(onlineBoardOrders);

          // New incoming order detection for audio chime & optional browser fallback auto-print
          const nextIds = new Set(onlineBoardOrders.map((o) => o.id));
          if (previousOrderIdsRef.current.size > 0) {
            const newlyArrivedIncoming = onlineBoardOrders.filter(
              (o) => !previousOrderIdsRef.current.has(o.id) && resolveOrderColumn(o) === "incoming",
            );
            if (newlyArrivedIncoming.length > 0) {
              playNewOrderChime();
              if (browserFallbackRef.current && printersRef.current.length === 0) {
                void (async () => {
                  const localAgentUp = await checkAgentStatus();
                  if (localAgentUp) return;
                  for (const ord of newlyArrivedIncoming) {
                    openBrowserPrintSlipRef.current(ord, "store_copy");
                  }
                })();
              }
            }
          }
          previousOrderIdsRef.current = nextIds;
        }

        setLastSync(new Date());
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          // Transient poll errors shouldn't spam toasts
        }
      } finally {
        if (targetStore === storeIdRef.current) {
          setLoadingOrders(false);
          setRefreshing(false);
        }
      }
    },
    [playNewOrderChime],
  );

  // Keep the latest print helper in a ref so loadBoardData stays referentially stable
  // (prevents the auth/init effect from re-running on every render → request storm / rate limit).
  const openBrowserPrintSlipRef = useRef(openBrowserPrintSlip);
  useEffect(() => {
    openBrowserPrintSlipRef.current = openBrowserPrintSlip;
  }, [openBrowserPrintSlip]);
  const loadBoardDataRef = useRef(loadBoardData);
  useEffect(() => {
    loadBoardDataRef.current = loadBoardData;
  }, [loadBoardData]);
  const loadPrintJobsRef = useRef(loadPrintJobs);
  useEffect(() => {
    loadPrintJobsRef.current = loadPrintJobs;
  }, [loadPrintJobs]);

  // ============================================================================
  // Auth & Location-Scoped Initialization (/api/v1/auth/staff/me)
  // ============================================================================

  useEffect(() => {
    let active = true;
    const syncCachedLogo = () => {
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
    syncCachedLogo();

    void (async () => {
      try {
        // Retry transient 429 / 5xx / network failures instead of wrongly showing "Access Denied".
        let res: Response | null = null;
        const backoffs = [0, 700, 1500, 3000, 5000];
        for (let attempt = 0; attempt < backoffs.length; attempt++) {
          if (backoffs[attempt] > 0) await new Promise((r) => setTimeout(r, backoffs[attempt]));
          if (!active) return;
          try {
            res = await fetch("/api/v1/auth/staff/me", {
              credentials: "include",
              headers: { Accept: "application/json" },
              cache: "no-store",
            });
          } catch {
            res = null;
          }
          if (res && (res.ok || res.status === 401 || res.status === 403)) break;
        }
        if (!active) return;

        if (!res || res.status === 401) {
          setAuthState("unauthenticated");
          return;
        }
        if (!res.ok) {
          setAuthState("denied");
          return;
        }

        const body = (await res.json()) as { data?: StaffProfile & { role?: string | null; is_owner?: boolean } };
        const profile = body?.data;
        if (!profile) {
          setAuthState("denied");
          return;
        }

        const perms = Array.isArray(profile.permissions) ? profile.permissions : [];
        const roleName = String(profile.role ?? "").toLowerCase();
        const isOwnerRole = roleName === "owner" || profile.is_owner === true;
        const superAdmin = Boolean(profile.is_super_admin);
        setPermissions(isOwnerRole && !perms.includes("*") ? ["*", ...perms] : perms);
        setIsSuperAdmin(superAdmin);

        const canAccessBoard =
          superAdmin ||
          isOwnerRole ||
          perms.includes("*") ||
          perms.includes("orders.view") ||
          perms.includes("orders.manage");

        if (!canAccessBoard) {
          setAuthState("denied");
          return;
        }

        // Build allowed stores list & enforce location scoping
        let storesList: StoreLocation[] = Array.isArray(profile.stores)
          ? profile.stores
          : profile.store
            ? [profile.store]
            : [];

        const scopedIds =
          Array.isArray(profile.assigned_store_ids) && profile.assigned_store_ids.length > 0
            ? profile.assigned_store_ids
            : Array.isArray(profile.allowed_store_ids) && profile.allowed_store_ids.length > 0
              ? profile.allowed_store_ids
              : null;

        if (scopedIds) {
          const allowedSet = new Set(scopedIds.map(String));
          const filtered = storesList.filter((s) => allowedSet.has(String(s.id)));
          if (filtered.length > 0) storesList = filtered;
        }

        const scoped = Boolean(profile.is_location_scoped);
        setIsLocationScoped(scoped);
        setAvailableStores(storesList);

        if (profile.logo_url) setStoreLogoUrl(profile.logo_url);
        if (profile.logo_dark_url) setStoreDarkLogoUrl(profile.logo_dark_url);
        if (typeof profile.logo_width_px === "number") setLogoWidthPx(profile.logo_width_px);
        if (typeof profile.show_store_name_with_logo === "boolean") {
          setShowStoreNameWithLogo(profile.show_store_name_with_logo);
        }
        if (profile.tenant?.name || profile.store?.name) {
          setTenantBrandName(profile.tenant?.name || profile.store?.name || "");
        }

        // Resolve initial store_id (validate ?store_id= against allowed storesList!)
        const urlStoreId =
          typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("store_id") || "" : "";
        const allowedIds = new Set(storesList.map((s) => s.id));
        const candidates = [
          urlStoreId,
          profile.active_store_id || "",
          profile.branch_id || "",
          profile.store?.id || "",
          storesList[0]?.id || "",
        ].filter(Boolean);
        const resolvedId = candidates.find((cid) => allowedIds.size === 0 || allowedIds.has(cid)) || storesList[0]?.id || "";

        setAuthState("authorized");

        if (resolvedId) {
          storeIdRef.current = resolvedId;
          setStoreId(resolvedId);
          if (typeof window !== "undefined" && urlStoreId && urlStoreId !== resolvedId) {
            const u = new URL(window.location.href);
            u.searchParams.set("store_id", resolvedId);
            window.history.replaceState({}, "", u.toString());
          }
          void loadBoardDataRef.current({ overrideStoreId: resolvedId });
        } else {
          setLoadingOrders(false);
        }
      } catch (err) {
        // Never mask a client-side bug as a permission problem.
        console.error("[Store Display] Failed to initialise profile", err);
        if (active) setAuthState("denied");
      }
    })();

    const onLogoEvt = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail === "object") {
        if ("logoUrl" in detail) setStoreLogoUrl(detail.logoUrl || "");
        if ("darkLogoUrl" in detail) setStoreDarkLogoUrl(detail.darkLogoUrl || "");
        if ("logoWidthPx" in detail) setLogoWidthPx(Number(detail.logoWidthPx) || 40);
        if ("showStoreNameWithLogo" in detail) setShowStoreNameWithLogo(detail.showStoreNameWithLogo !== false);
      } else {
        syncCachedLogo();
      }
    };
    window.addEventListener("selfx-logo-changed", onLogoEvt);
    return () => {
      active = false;
      window.removeEventListener("selfx-logo-changed", onLogoEvt);
    };
    // Run the profile/auth bootstrap exactly once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 6-second smart poll for Orders + Printers + Departments
  useSmartPoll(
    async (signal) => {
      if (authState !== "authorized" || !storeIdRef.current) return;
      await loadBoardData({ signal });
      if (printerDrawerOpen) {
        await loadPrintJobs(storeIdRef.current);
      }
    },
    6000,
    { enabled: authState === "authorized" && Boolean(storeId), immediate: false },
  );

  // Instant cross-tab sync via BroadcastChannel("selfx_orders_sync")
  useEffect(() => {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    const bc = new BroadcastChannel("selfx_orders_sync");
    broadcastRef.current = bc;
    bc.onmessage = () => {
      if (storeIdRef.current) void loadBoardDataRef.current();
    };
    return () => {
      bc.close();
      broadcastRef.current = null;
    };
  }, []);

  // Load print jobs whenever the drawer opens
  useEffect(() => {
    if (printerDrawerOpen && storeId) {
      void loadPrintJobs(storeId);
    }
  }, [printerDrawerOpen, storeId, loadPrintJobs]);

  // Location switch handler
  const handleSwitchLocation = (nextStoreId: string) => {
    if (!nextStoreId || nextStoreId === storeId) return;
    storeIdRef.current = nextStoreId;
    setStoreId(nextStoreId);
    setDepartmentFilter("all");
    setWarehouseDepts([]);
    setPrinters([]);
    printersRef.current = [];
    setPrintJobs([]);
    setDismissedFailoverIds({});
    setApiShowKioskPickup(false);
    setChannelScope("all");
    previousOrderIdsRef.current = new Set();
    setLoadingOrders(true);
    if (typeof window !== "undefined") {
      const u = new URL(window.location.href);
      u.searchParams.set("store_id", nextStoreId);
      u.searchParams.delete("department");
      window.history.replaceState({}, "", u.toString());
    }
    void loadBoardData({ manual: true, overrideStoreId: nextStoreId });
  };

  // ============================================================================
  // Order Transitions & Mutations
  // ============================================================================

  const withOrderBusy = async (orderId: string, fn: () => Promise<void>) => {
    setBusyOrderIds((prev) => ({ ...prev, [orderId]: true }));
    try {
      await fn();
    } finally {
      setBusyOrderIds((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    }
  };

  const transitionOrder = async (
    order: DisplayOrder,
    toStatus: string,
    extraPayload?: Record<string, unknown>,
    successMsg?: string,
  ): Promise<boolean> => {
    const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}/transitions`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": readCsrf(),
      },
      body: JSON.stringify({ to: toStatus, ...(extraPayload || {}) }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
      notify.error(body?.error?.message || body?.message || `Could not move ${order.number} to ${toStatus}.`);
      return false;
    }

    const nowIso = new Date().toISOString();
    setOrders((prev) =>
      prev.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: toStatus,
              updated_at: nowIso,
              ...(toStatus === "out_for_delivery" ? { dispatched_at: nowIso } : {}),
              ...(toStatus === "picked_up" || toStatus === "delivered" ? { delivered_at: nowIso } : {}),
            }
          : o,
      ),
    );
    playTransitionChime();
    if (successMsg) notify.ok(successMsg);
    notifySyncChannel();
    return true;
  };

  // Placed -> Accepted -> Packing (2-step chain)
  const handleAcceptAndPack = async (order: DisplayOrder) => {
    await withOrderBusy(order.id, async () => {
      const acceptedOk = await transitionOrder(order, "accepted");
      if (!acceptedOk) {
        void loadBoardData();
        return;
      }
      const packingOk = await transitionOrder(
        { ...order, status: "accepted" },
        "packing",
        undefined,
        `${order.number} accepted and moved to Packing`,
      );
      if (!packingOk) {
        notify.warn(`${order.number} was accepted, but could not start packing yet.`);
      }
      void loadBoardData();
    });
  };

  const handleSingleTransition = async (order: DisplayOrder, toStatus: string, label: string) => {
    await withOrderBusy(order.id, async () => {
      const ok = await transitionOrder(order, toStatus, undefined, `${order.number} ${label}`);
      if (!ok) void loadBoardData();
    });
  };

  // Reject Order Modal submit
  const handleConfirmReject = async () => {
    if (!rejectModalOrder) return;
    setRejectSubmitting(true);
    try {
      const ok = await transitionOrder(
        rejectModalOrder,
        "rejected",
        rejectReason.trim() ? { reason: rejectReason.trim() } : undefined,
        `${rejectModalOrder.number} rejected`,
      );
      if (ok) {
        setRejectModalOrder(null);
      } else {
        void loadBoardData();
      }
    } finally {
      setRejectSubmitting(false);
    }
  };

  // Estimated Delivery Modal open & save
  const openEstDeliveryModal = (order: DisplayOrder) => {
    setEstModalOrder(order);
    setEstDateValue(order.estimated_delivery_date || new Date().toISOString().slice(0, 10));
    setEstNoteValue(order.estimated_delivery_note || "");
    setEstNotifyCustomer(true);
  };

  const handleSaveEstDelivery = async () => {
    if (!estModalOrder) return;
    if (!estDateValue) {
      notify.error("Please select an estimated delivery date.");
      return;
    }
    setSavingEstDelivery(true);
    try {
      const res = await fetch(`/api/v1/orders/${encodeURIComponent(estModalOrder.id)}/estimated-delivery`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readCsrf(),
        },
        body: JSON.stringify({
          estimated_delivery_date: estDateValue,
          estimated_delivery_note: estNoteValue.trim() || null,
          notify_customer: estNotifyCustomer,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify.error(body?.error?.message || body?.message || "Failed to update estimated delivery date.");
        return;
      }
      const prettyLabel = `Est: ${formatShortDate(estDateValue)}`;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === estModalOrder.id
            ? {
                ...o,
                estimated_delivery_date: estDateValue,
                estimated_delivery_label: prettyLabel,
                estimated_delivery_note: estNoteValue.trim() || null,
              }
            : o,
        ),
      );
      notify.ok(`Estimated delivery updated for ${estModalOrder.number}`);
      notifySyncChannel();
      setEstModalOrder(null);
      void loadBoardData();
    } catch {
      notify.error("Network error updating estimated delivery date.");
    } finally {
      setSavingEstDelivery(false);
    }
  };

  // ============================================================================
  // Persisted Line-Item Pick Checklist (POST /api/v1/orders/{id}/lines/{lineId}/pick)
  // ============================================================================

  const resolveLineId = async (order: DisplayOrder, line: OrderLine, lineIndex: number): Promise<string | null> => {
    if (line.id) return String(line.id);
    if (line.line_id) return String(line.line_id);
    const cached = resolvedLineIdsRef.current[order.id]?.[lineIndex];
    if (cached) return cached;

    try {
      const res = await fetch(`/api/v1/orders/${encodeURIComponent(order.id)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { data?: { lines?: OrderLine[] } };
      const detailLines = body?.data?.lines ?? [];
      const map: Record<number, string> = {};
      detailLines.forEach((dl, idx) => {
        if (dl.id) map[idx] = String(dl.id);
      });
      resolvedLineIdsRef.current[order.id] = map;

      // Match by index first, then store_item_id/name
      if (detailLines[lineIndex]?.id) return String(detailLines[lineIndex].id);
      const matched = detailLines.find(
        (dl) =>
          (line.store_item_id && dl.store_item_id === line.store_item_id) ||
          (dl.name && dl.name === line.name),
      );
      return matched?.id ? String(matched.id) : null;
    } catch {
      return null;
    }
  };

  const applyOptimisticLinePick = (
    orderId: string,
    lineKey: { id?: string | null; index: number },
    patch: Partial<OrderLine>,
  ) => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        return {
          ...o,
          lines: (o.lines || []).map((l, idx) => {
            const match = (lineKey.id && (l.id === lineKey.id || l.line_id === lineKey.id)) || idx === lineKey.index;
            return match ? { ...l, ...patch } : l;
          }),
        };
      }),
    );
  };

  const handleToggleLinePicked = async (order: DisplayOrder, line: OrderLine, lineIndex: number) => {
    if (!canPickLines) {
      notify.warn("You do not have permission to update pick status.");
      return;
    }
    const key = `${order.id}:${line.id || lineIndex}`;
    if (pickingLineKeys[key]) return;

    const currentlyPicked = (line.pick_result || "").toLowerCase() === "picked";
    const nextStatus: PickStatus = currentlyPicked ? "pending" : "picked";
    const nextQty = currentlyPicked ? 0 : line.qty;

    setPickingLineKeys((prev) => ({ ...prev, [key]: true }));
    const prevSnapshot: Partial<OrderLine> = {
      pick_result: line.pick_result,
      picked_qty: line.picked_qty,
    };

    // Optimistic UI update
    applyOptimisticLinePick(
      order.id,
      { id: line.id || line.line_id, index: lineIndex },
      { pick_result: nextStatus, picked_qty: nextQty },
    );

    try {
      const lineId = await resolveLineId(order, line, lineIndex);
      if (!lineId) {
        notify.error("Could not resolve line ID for persistence.");
        applyOptimisticLinePick(order.id, { id: line.id || line.line_id, index: lineIndex }, prevSnapshot);
        return;
      }

      const res = await fetch(
        `/api/v1/orders/${encodeURIComponent(order.id)}/lines/${encodeURIComponent(lineId)}/pick`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readCsrf(),
          },
          body: JSON.stringify({
            status: nextStatus,
            result: nextStatus,
            picked_qty: nextQty,
          }),
        },
      );

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        applyOptimisticLinePick(order.id, { id: lineId, index: lineIndex }, prevSnapshot);
        notify.error(body?.error?.message || body?.message || "Could not save item pick status.");
        return;
      }

      notifySyncChannel();
    } catch {
      applyOptimisticLinePick(order.id, { id: line.id || line.line_id, index: lineIndex }, prevSnapshot);
      notify.error("Network error saving item pick status.");
    } finally {
      setPickingLineKeys((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const openPickExceptionModal = (order: DisplayOrder, line: OrderLine, lineIndex: number) => {
    setPickExceptionTarget({ order, line, lineIndex });
    const existing = (line.pick_result || "").toLowerCase();
    setPickExceptionMode(existing === "substituted" ? "substituted" : existing === "damaged" ? "damaged" : "unavailable");
    setSubstituteName(line.substitute_name || "");
    setSubstituteItemId(line.substitute_item_id || null);
    setPickExceptionNote(line.pick_note || "");
    setSubCatalogQuery("");
    setSubCatalogResults([]);
  };

  // Search catalog for optional replacement item inside OOS / Sub modal
  useEffect(() => {
    if (!pickExceptionTarget || pickExceptionMode !== "substituted" || !storeId) return;
    const q = subCatalogQuery.trim();
    if (q.length < 2) {
      setSubCatalogResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSubCatalogLoading(true);
      try {
        const res = await fetch(
          `/api/v1/stores/${encodeURIComponent(storeId)}/items?q=${encodeURIComponent(q)}&per_page=6`,
          { credentials: "include", headers: { Accept: "application/json" } },
        );
        if (res.ok) {
          const body = (await res.json()) as {
            data?: CatalogSearchItem[] | { items?: CatalogSearchItem[]; data?: CatalogSearchItem[] };
          };
          const list = Array.isArray(body?.data)
            ? body.data
            : Array.isArray(body?.data?.items)
              ? body.data.items
              : Array.isArray(body?.data?.data)
                ? body.data.data
                : [];
          setSubCatalogResults(list.slice(0, 6));
        }
      } catch {
        // Ignore search error
      } finally {
        setSubCatalogLoading(false);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [pickExceptionTarget, pickExceptionMode, storeId, subCatalogQuery]);

  const handleSubmitPickException = async () => {
    if (!pickExceptionTarget) return;
    const { order, line, lineIndex } = pickExceptionTarget;
    if (pickExceptionMode === "substituted" && !substituteName.trim() && !substituteItemId) {
      notify.error("Enter or select a replacement item for substitution.");
      return;
    }
    setPickExceptionSubmitting(true);
    try {
      const lineId = await resolveLineId(order, line, lineIndex);
      if (!lineId) {
        notify.error("Could not resolve order line ID.");
        return;
      }

      const payload: Record<string, unknown> = {
        status: pickExceptionMode,
        result: pickExceptionMode,
        picked_qty: pickExceptionMode === "substituted" ? line.qty : 0,
        note: pickExceptionNote.trim() || undefined,
      };
      if (pickExceptionMode === "substituted") {
        payload.substitute_name = substituteName.trim() || undefined;
        if (substituteItemId) payload.substitute_item_id = substituteItemId;
      }

      const res = await fetch(
        `/api/v1/orders/${encodeURIComponent(order.id)}/lines/${encodeURIComponent(lineId)}/pick`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readCsrf(),
          },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify.error(body?.error?.message || body?.message || "Could not update item pick exception.");
        return;
      }

      applyOptimisticLinePick(
        order.id,
        { id: lineId, index: lineIndex },
        {
          pick_result: pickExceptionMode,
          picked_qty: pickExceptionMode === "substituted" ? line.qty : 0,
          substitute_item_id: pickExceptionMode === "substituted" ? substituteItemId : null,
          substitute_name: pickExceptionMode === "substituted" ? substituteName.trim() || null : null,
          pick_note: pickExceptionNote.trim() || null,
        },
      );
      notify.ok(
        pickExceptionMode === "unavailable"
          ? `Marked "${line.name}" as Out of Stock`
          : pickExceptionMode === "damaged"
            ? `Marked "${line.name}" as Damaged`
            : `Substituted "${line.name}"`,
      );
      notifySyncChannel();
      setPickExceptionTarget(null);
      void loadBoardData();
    } catch {
      notify.error("Network error updating item status.");
    } finally {
      setPickExceptionSubmitting(false);
    }
  };

  // ============================================================================
  // Assign Driver Modal (Fetches GET /api/v1/delivery/drivers)
  // ============================================================================

  const openDriverModal = async (order: DisplayOrder) => {
    setDriverModalOrder(order);
    setDriverSearch("");
    setDriversLoading(true);
    try {
      const res = await fetch("/api/v1/delivery/drivers", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: { drivers?: DriverRow[] } | DriverRow[] };
        const list = Array.isArray(body?.data)
          ? body.data
          : Array.isArray(body?.data?.drivers)
            ? body.data.drivers
            : [];
        setDrivers(list);
      } else {
        notify.error("Could not load delivery drivers.");
      }
    } catch {
      notify.error("Network error loading drivers.");
    } finally {
      setDriversLoading(false);
    }
  };

  const handleAssignDriver = async (driver: DriverRow) => {
    if (!driverModalOrder) return;
    const order = driverModalOrder;
    const driverName = driver.name || driver.display_name || "Driver";
    setAssigningDriverId(driver.id);
    try {
      const res = await fetch(`/api/v1/delivery/orders/${encodeURIComponent(order.id)}/assign`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readCsrf(),
        },
        body: JSON.stringify({
          staff_id: driver.id,
          staff_name: driverName,
          ...(driver.phone ? { staff_phone: driver.phone } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify.error(body?.error?.message || body?.message || "Could not assign driver.");
        return;
      }

      // Keep card cleanly visible in Column 3 with partner_assigned + assigned driver badge!
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? {
                ...o,
                status: "partner_assigned",
                delivery_status: "assigned",
                delivery_staff_id: driver.id,
                delivery_staff_name: driverName,
                delivery_staff_phone: driver.phone || null,
              }
            : o,
        ),
      );
      playTransitionChime();
      notify.ok(`Assigned ${driverName} to ${order.number}`);
      notifySyncChannel();
      setDriverModalOrder(null);
      void loadBoardData();
    } catch {
      notify.error("Network error assigning driver.");
    } finally {
      setAssigningDriverId(null);
    }
  };

  // ============================================================================
  // Printer Drawer Actions (Test Print & Retry Failed Job)
  // ============================================================================

  const handleTestPrint = async (printer: StorePrinter) => {
    setTestingPrinterId(printer.id);
    try {
      let res: Response;
      if (canManagePrinters) {
        res = await fetch(`/api/v1/printers/${encodeURIComponent(printer.id)}/test-print`, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": readCsrf() },
        });
      } else {
        res = await fetch("/api/v1/print-jobs", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readCsrf(),
          },
          body: JSON.stringify({
            kind: "receipt",
            store_id: storeId,
            printer_id: printer.id,
            purpose: "test",
          }),
        });
      }
      if (res.ok) {
        notify.ok(`Test print queued on ${printer.name}`);
        void loadPrintJobs(storeId);
      } else {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify.error(body?.error?.message || body?.message || "Failed to send test print.");
      }
    } catch {
      notify.error("Network error sending test print.");
    } finally {
      setTestingPrinterId(null);
    }
  };

  const handleRetryPrintJob = async (job: PrintJobRow) => {
    setRetryingJobId(job.id);
    try {
      // Try dedicated retry endpoint first if supported
      const retryRes = await fetch(`/api/v1/print-jobs/${encodeURIComponent(job.id)}/retry`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": readCsrf() },
      });
      if (retryRes.ok) {
        notify.ok("Print job re-queued for printing.");
        void loadPrintJobs(storeId);
        return;
      }

      // Fallback: enqueue fresh print job with same target
      const payload: Record<string, unknown> = {
        kind: job.kind || "receipt",
        store_id: storeId,
        purpose: job.purpose === "test" ? "test" : "reprint",
      };
      if (job.order_id) {
        payload.order_id = job.order_id;
        payload.copy_type = job.purpose === "customer_receipt" ? "customer_receipt" : "store_copy";
      } else if (job.sale_id) {
        payload.sale_id = job.sale_id;
      } else if (job.command_plan) {
        payload.command_plan = job.command_plan;
      }
      if (job.printer_id) payload.printer_id = job.printer_id;

      const enqueueRes = await fetch("/api/v1/print-jobs", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readCsrf(),
        },
        body: JSON.stringify(payload),
      });
      if (enqueueRes.ok) {
        notify.ok("Print job re-queued for printing.");
        void loadPrintJobs(storeId);
      } else {
        const body = (await enqueueRes.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify.error(body?.error?.message || body?.message || "Could not retry print job.");
      }
    } catch {
      notify.error("Network error retrying print job.");
    } finally {
      setRetryingJobId(null);
    }
  };

  // ============================================================================
  // Filtering & Column Bucketing (Client-side Dept Filtering -> Accurate Counts!)
  // ============================================================================

  // Step 1: Channel & Kiosk scope + non-ignored statuses
  const channelScopedOrders = useMemo(() => {
    return orders.filter((order) => {
      if (isCounterOrder(order)) return false;
      const col = resolveOrderColumn(order);
      if (col === "ignored") return false;
      const kiosk = isKioskOrder(order);
      if (!kioskPickupEnabled && kiosk) return false;
      if (kioskPickupEnabled) {
        if (channelScope === "online" && kiosk) return false;
        if (channelScope === "kiosk" && !kiosk) return false;
      }
      return true;
    });
  }, [orders, kioskPickupEnabled, channelScope]);

  // Step 2: 12-hour window filter (eliminates stale 30-day zombies by default!)
  const olderHiddenCount = useMemo(() => {
    return channelScopedOrders.filter((order) => {
      const col = resolveOrderColumn(order);
      const refTs =
        col === "dispatched"
          ? order.delivered_at || order.dispatched_at || order.updated_at || order.created_at
          : order.created_at;
      return !isWithinHours(refTs, TWELVE_HOURS_MS);
    }).length;
  }, [channelScopedOrders]);

  const timeScopedOrders = useMemo(() => {
    if (showOlder) return channelScopedOrders;
    return channelScopedOrders.filter((order) => {
      const col = resolveOrderColumn(order);
      const refTs =
        col === "dispatched"
          ? order.delivered_at || order.dispatched_at || order.updated_at || order.created_at
          : order.created_at;
      return isWithinHours(refTs, TWELVE_HOURS_MS);
    });
  }, [channelScopedOrders, showOlder]);

  // Step 3: Department badge counts (ALWAYS accurate across ALL departments!)
  const departmentCounts = useMemo(() => {
    const counts: Record<string, number> = { all: timeScopedOrders.length };
    for (const dept of warehouseDepts) {
      counts[dept.id] = timeScopedOrders.filter((o) => orderMatchesDepartment(o, dept.id)).length;
    }
    return counts;
  }, [timeScopedOrders, warehouseDepts]);

  // Step 4: Quick filter counts (scoped by selected department)
  const deptFilteredOrders = useMemo(() => {
    if (departmentFilter === "all") return timeScopedOrders;
    return timeScopedOrders.filter((o) => orderMatchesDepartment(o, departmentFilter));
  }, [timeScopedOrders, departmentFilter]);

  const quickCounts = useMemo(() => {
    let prepaid = 0;
    let cod = 0;
    let urgent = 0;
    for (const o of deptFilteredOrders) {
      if (isPrepaidPaid(o)) prepaid += 1;
      if (isCodOrder(o)) cod += 1;
      const col = resolveOrderColumn(o);
      if (col !== "dispatched" && elapsedMinutesSince(o.created_at) >= 10) urgent += 1;
    }
    return { all: deptFilteredOrders.length, prepaid, cod, urgent };
  }, [deptFilteredOrders]);

  // Step 5: Final filtered list (quick filter + search)
  const visibleOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deptFilteredOrders.filter((order) => {
      const col = resolveOrderColumn(order);
      if (quickFilter === "prepaid" && !isPrepaidPaid(order)) return false;
      if (quickFilter === "cod" && !isCodOrder(order)) return false;
      if (quickFilter === "urgent" && (col === "dispatched" || elapsedMinutesSince(order.created_at) < 10)) {
        return false;
      }
      if (q) {
        const token = plainToken(order.token_number, order.token_display || order.display_token);
        const hit =
          order.number.toLowerCase().includes(q) ||
          token.toLowerCase().includes(q) ||
          (order.customer_name || "").toLowerCase().includes(q) ||
          (order.customer_phone || "").toLowerCase().includes(q) ||
          (order.delivery_staff_name || "").toLowerCase().includes(q) ||
          (order.lines || []).some(
            (l) =>
              l.name.toLowerCase().includes(q) ||
              (l.sku || "").toLowerCase().includes(q) ||
              (l.bin_code || "").toLowerCase().includes(q),
          );
        if (!hit) return false;
      }
      return true;
    });
  }, [deptFilteredOrders, quickFilter, search]);

  // Bucketed columns (oldest active first for FIFO picking; newest dispatched first)
  const incomingOrders = useMemo(
    () =>
      visibleOrders
        .filter((o) => resolveOrderColumn(o) === "incoming")
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()),
    [visibleOrders],
  );
  const packingOrders = useMemo(
    () =>
      visibleOrders
        .filter((o) => resolveOrderColumn(o) === "packing")
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()),
    [visibleOrders],
  );
  const readyOrders = useMemo(
    () =>
      visibleOrders
        .filter((o) => resolveOrderColumn(o) === "ready")
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()),
    [visibleOrders],
  );
  const dispatchedOrders = useMemo(
    () =>
      visibleOrders
        .filter((o) => resolveOrderColumn(o) === "dispatched")
        .sort((a, b) => {
          const aTs = new Date(a.delivered_at || a.dispatched_at || a.updated_at || a.created_at).getTime();
          const bTs = new Date(b.delivered_at || b.dispatched_at || b.updated_at || b.created_at).getTime();
          return bTs - aTs;
        }),
    [visibleOrders],
  );

  const gridOrders = useMemo(() => {
    if (stageFilter === "incoming") return incomingOrders;
    if (stageFilter === "packing") return packingOrders;
    if (stageFilter === "ready") return readyOrders;
    if (stageFilter === "dispatched") return dispatchedOrders;
    return [...incomingOrders, ...packingOrders, ...readyOrders, ...dispatchedOrders];
  }, [stageFilter, incomingOrders, packingOrders, readyOrders, dispatchedOrders]);

  // Printer status summary for Top Header Pill
  const printerPillMeta = useMemo(() => {
    const activePrinters = printers.filter((p) => p.is_active !== false);
    const onlinePrinters = activePrinters.filter((p) => (p.status || "").toLowerCase() === "online");
    const offlineCount = activePrinters.length - onlinePrinters.length;

    if (activePrinters.length === 0) {
      return {
        tone: "muted" as const,
        label: browserFallbackAutoPrint ? "Browser Print Fallback · ON" : "No Printer Linked",
        pulse: false,
      };
    }
    if (onlinePrinters.length === activePrinters.length) {
      const label =
        onlinePrinters.length === 1
          ? `${onlinePrinters[0].name} · Auto-Print ON`
          : `${onlinePrinters.length} Printers · Auto-Print ON`;
      return { tone: "emerald" as const, label, pulse: true };
    }
    if (onlinePrinters.length > 0) {
      return {
        tone: "amber" as const,
        label: `${activePrinters.length} Printers · ${offlineCount} Offline`,
        pulse: false,
      };
    }
    return {
      tone: "rose" as const,
      label: activePrinters.length === 1 ? `${activePrinters[0].name} · Offline` : "Printer Offline",
      pulse: false,
    };
  }, [printers, browserFallbackAutoPrint]);

  // Recent Printer Failover Alerts (last 30 minutes from print_jobs command_plan.metadata)
  const activeFailoverAlerts = useMemo<FailoverAlertGroup[]>(() => {
    const nowMs = Date.now();
    const grouped = new Map<string, FailoverAlertGroup>();

    for (const job of printJobs) {
      if (dismissedFailoverIds[job.id]) continue;
      const createdMs = new Date(job.created_at).getTime();
      if (Number.isNaN(createdMs) || nowMs - createdMs > FAILOVER_ALERT_WINDOW_MS) continue;
      const info = extractJobFailoverMeta(job);
      if (!info) continue;

      const key = `${info.message}::${info.fromPrinterName || ""}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.jobIds.push(info.jobId);
        if (new Date(info.createdAt).getTime() > new Date(existing.createdAt).getTime()) {
          existing.createdAt = info.createdAt;
          existing.toPrinterId = info.toPrinterId;
        }
      } else {
        grouped.set(key, {
          key,
          jobIds: [info.jobId],
          message: info.message,
          fromPrinterName: info.fromPrinterName,
          toPrinterId: info.toPrinterId,
          reason: info.reason,
          createdAt: info.createdAt,
        });
      }
    }

    return [...grouped.values()].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [printJobs, dismissedFailoverIds, lastSync]);

  const dismissFailoverAlert = useCallback((jobIds: string[]) => {
    setDismissedFailoverIds((prev) => {
      const next = { ...prev };
      for (const id of jobIds) next[id] = true;
      return next;
    });
  }, []);

  const filteredDrivers = useMemo(() => {
    const q = driverSearch.trim().toLowerCase();
    const list = drivers.filter((d) => {
      if (!q) return true;
      const name = (d.name || d.display_name || "").toLowerCase();
      return (
        name.includes(q) ||
        (d.phone || "").toLowerCase().includes(q) ||
        (d.vehicle_number || "").toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => Number(Boolean(b.is_online)) - Number(Boolean(a.is_online)));
  }, [drivers, driverSearch]);

  // ============================================================================
  // Render Guards (Loading / Unauthenticated / Access Denied)
  // ============================================================================

  if (authState === "loading") {
    return (
      <div data-theme={theme} className="grid h-screen w-full place-items-center bg-bg text-ink">
        <div className="flex flex-col items-center gap-3">
          <RefreshCw size={24} className="animate-spin text-accent" />
          <p className="text-sm font-medium text-muted">Verifying fulfillment workspace permissions...</p>
        </div>
      </div>
    );
  }

  if (authState === "unauthenticated" || authState === "denied") {
    return (
      <div data-theme={theme} className="grid h-screen w-full place-items-center bg-bg px-4 text-ink">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-8 text-center shadow-2xl">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
            <ShieldAlert size={26} />
          </div>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">
            {authState === "unauthenticated" ? "Sign in required" : "Access Denied"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {authState === "unauthenticated"
              ? "Please sign in with your staff account to view the Online Fulfillment Display."
              : "Your account does not have permission to view the Online Fulfillment Store Display. Ask an administrator to grant orders.view or orders.manage."}
          </p>
          <div className="mt-6 flex items-center justify-center gap-2.5">
            <a
              href={authState === "unauthenticated" ? "/login" : "/"}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent-btn px-5 text-sm font-semibold text-accent-ink transition hover:bg-accent-hover"
            >
              <ArrowLeft size={15} />
              <span>{authState === "unauthenticated" ? "Go to Sign In" : "Back to Dashboard"}</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // Active Display Variables
  // ============================================================================

  const activeLocationTitle = activeStore?.name || tenantBrandName || "Online Fulfillment";
  const resolvedLogo = theme === "dark" ? storeDarkLogoUrl || storeLogoUrl : storeLogoUrl || storeDarkLogoUrl;
  const activeDeptObj =
    departmentFilter !== "all" ? warehouseDepts.find((d) => d.id === departmentFilter) ?? null : null;

  const renderCard = (order: DisplayOrder) => {
    const col = resolveOrderColumn(order);
    if (col === "ignored") return null;
    const scopedLines = activeDeptObj
      ? (order.lines || []).filter((l) => l.department_id === activeDeptObj.id)
      : (order.lines || []);
    const displayOrder = activeDeptObj ? { ...order, lines: scopedLines } : order;
    const isFulfilledForOtherStore = Boolean(
      (order.allocated_store_id && order.store_id && order.allocated_store_id !== order.store_id) ||
        (isWarehouseHub && order.store_name && activeStore?.name && order.store_name !== activeStore.name),
    );

    return (
      <FulfillmentOrderCard
        key={order.id}
        order={displayOrder}
        column={col}
        busy={Boolean(busyOrderIds[order.id])}
        canManageOrders={canManageOrders}
        canPickLines={canPickLines}
        canDispatch={canDispatch}
        activeDepartmentName={activeDeptObj?.counter_name}
        totalOrderLines={(order.lines || []).length}
        showLineDepartments={departmentFilter === "all" && warehouseDepts.length > 1}
        sellingStoreName={isFulfilledForOtherStore ? order.store_name || null : null}
        pickingLineKeys={pickingLineKeys}
        onAcceptAndPack={() => void handleAcceptAndPack(order)}
        onAcceptOnly={() => void handleSingleTransition(order, "accepted", "accepted")}
        onReject={() => {
          setRejectReason(REJECT_PRESETS[0]);
          setRejectModalOrder(order);
        }}
        onStartPacking={() => void handleSingleTransition(order, "packing", "moved to Packing")}
        onMarkReady={() => {
          const target = order.fulfillment === "pickup" ? "ready_for_pickup" : "ready";
          const msg = target === "ready_for_pickup" ? "marked Ready for Pickup" : "marked Ready for Dispatch";
          void handleSingleTransition(order, target, msg);
        }}
        onRevertToAccepted={() => void handleSingleTransition(order, "accepted", "moved back to Incoming")}
        onRevertToPacking={() => void handleSingleTransition(order, "packing", "moved back to Packing")}
        onAssignDriver={() => void openDriverModal(order)}
        onHandOverToDriver={() => void handleSingleTransition(order, "out_for_delivery", "handed over to driver")}
        onMarkPickedUp={() => void handleSingleTransition(order, "picked_up", "marked as Picked Up")}
        onRecallToReady={() => void handleSingleTransition(order, "ready", "recalled to Ready for Dispatch")}
        onEditEstDelivery={() => openEstDeliveryModal(order)}
        onInspectRouting={() => setRoutingModalOrder(order)}
        onReassignLocation={() => setReassignModalOrder(order)}
        onToggleLinePick={(line, idx) => void handleToggleLinePicked(order, line, idx)}
        onOpenPickException={(line, idx) => openPickExceptionModal(order, line, idx)}
        onPrint={(mode) => void handlePrintOrder(order, mode)}
      />
    );
  };

  return (
    <div
      data-theme={theme}
      className="flex h-screen w-full flex-col overflow-hidden bg-bg text-ink transition-colors duration-150"
    >
      {/* =====================================================================
          ROW 1: COMPACT SINGLE-LINE FULFILLMENT HEADER
         ===================================================================== */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2 lg:px-5">
        {/* Left: Logo + Location Title + Compact Role Badge + Location Switcher */}
        <div className="flex min-w-0 items-center gap-2.5">
          {resolvedLogo ? (
            <img
              src={resolvedLogo}
              alt={activeLocationTitle}
              style={{ maxWidth: `${Math.max(76, Math.min(116, logoWidthPx || 100))}px` }}
              className="h-8 w-auto shrink-0 rounded-lg object-contain"
            />
          ) : (
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-2xs">
              {isWarehouseHub ? <Warehouse size={16} /> : <Package size={16} />}
            </div>
          )}

          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <h1 className="truncate text-[14.5px] font-semibold tracking-tight text-ink">
                {showStoreNameWithLogo ? activeLocationTitle : "Fulfillment"}
              </h1>
              <span
                title={isWarehouseHub ? "Warehouse Fulfillment Hub" : "Retail Store Fulfillment"}
                className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  isWarehouseHub
                    ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                    : "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300"
                }`}
              >
                {isWarehouseHub ? <Warehouse size={10} /> : <Store size={10} />}
                <span className="hidden sm:inline">{isWarehouseHub ? "Warehouse" : "Store"}</span>
              </span>
              {!canManageOrders ? (
                <span className="inline-flex shrink-0 items-center rounded-md border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                  View Only
                </span>
              ) : null}
            </div>

            <div
              className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-muted"
              title={`Last synced at ${lastSync.toLocaleTimeString()}`}
            >
              <span className="inline-flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>Live</span>
              </span>
              {currentTime ? (
                <>
                  <span className="opacity-40">·</span>
                  <span className="font-mono tabular-nums">{currentTime}</span>
                </>
              ) : null}
            </div>
          </div>

          {/* Location Switcher or Locked Scoped Warehouse Badge */}
          {availableStores.length > 1 ? (
            <div className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface-muted px-2 text-[12px] font-semibold text-ink">
              {isWarehouseHub ? (
                <Warehouse size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <Store size={13} className="shrink-0 text-accent" />
              )}
              <select
                value={storeId}
                aria-label="Switch store or warehouse"
                onChange={(e) => handleSwitchLocation(e.target.value)}
                className="max-w-[130px] cursor-pointer truncate bg-transparent pr-1 text-[12px] font-semibold text-ink outline-none"
              >
                {availableStores.map((st) => (
                  <option key={st.id} value={st.id} className="bg-surface text-ink">
                    {st.name}
                    {isWarehouseLocation(st) ? " (Warehouse)" : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : isLocationScoped && activeStore ? (
            <div
              title="Your account is scoped to this assigned location"
              className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface-muted px-2.5 text-[12px] font-semibold text-muted"
            >
              <Lock size={12} className="shrink-0" />
              <span className="max-w-[130px] truncate">{activeStore.name}</span>
            </div>
          ) : null}
        </div>

        {/* Right: Compact Search + Icon-Only Printer Status & Utility Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Search Input */}
          <div className="relative hidden w-44 md:block lg:w-52">
            <Search size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              placeholder="Order #, customer, SKU..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-xl border border-line bg-surface-muted pl-8 pr-6 text-[12px] font-medium text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
            />
            {search ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted hover:text-ink"
              >
                <X size={12} />
              </button>
            ) : null}
          </div>

          {/* Compact Icon Printer Status Pill (Full details on hover & drawer) */}
          {(() => {
            const hasFailoverAlert = activeFailoverAlerts.length > 0;
            const effectiveTone =
              hasFailoverAlert && printerPillMeta.tone !== "rose" ? "amber" : printerPillMeta.tone;
            const buttonLabel = hasFailoverAlert
              ? `${printerPillMeta.label} · ${activeFailoverAlerts[0].message}`
              : printerPillMeta.label;
            return (
              <button
                type="button"
                onClick={() => setPrinterDrawerOpen(true)}
                title={buttonLabel}
                aria-label={buttonLabel}
                className={`relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-[11.5px] font-semibold transition ${
                  effectiveTone === "emerald"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
                    : effectiveTone === "amber"
                      ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100/80 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/20"
                      : effectiveTone === "rose"
                        ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100/80 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/20"
                        : "border-line bg-surface-muted text-muted hover:text-ink"
                }`}
              >
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    effectiveTone === "emerald"
                      ? `bg-emerald-500 ${printerPillMeta.pulse ? "animate-pulse" : ""}`
                      : effectiveTone === "amber"
                        ? "bg-amber-500 animate-pulse"
                        : effectiveTone === "rose"
                          ? "bg-rose-500"
                          : "bg-slate-400"
                  }`}
                />
                <Printer size={14} className="shrink-0" />
                {hasFailoverAlert ? (
                  <>
                    <span className="hidden items-center gap-1 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 sm:inline-flex dark:bg-amber-400/20 dark:text-amber-200">
                      <AlertTriangle size={10} className="shrink-0" />
                      <span>Failover</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-surface"
                    />
                  </>
                ) : null}
              </button>
            );
          })()}

          {/* View Mode Toggle (Kanban 4-Col vs Compact Grid) */}
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === "columns" ? "grid" : "columns"))}
            title={viewMode === "columns" ? "Switch to Compact Grid View" : "Switch to 4-Column Kanban Board"}
            aria-label={viewMode === "columns" ? "Switch to Compact Grid View" : "Switch to 4-Column Kanban Board"}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
          >
            {viewMode === "columns" ? <Columns3 size={14.5} /> : <LayoutGrid size={14.5} />}
          </button>

          {/* Sound Chime Toggle */}
          <button
            type="button"
            onClick={toggleSound}
            title={soundEnabled ? "New order chime ON (click to mute)" : "Sound muted (click to enable)"}
            aria-label={soundEnabled ? "Mute new order sound" : "Enable new order sound"}
            className={`inline-flex size-8 cursor-pointer items-center justify-center rounded-xl border transition ${
              soundEnabled
                ? "border-accent/30 bg-accent-soft text-accent"
                : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            {soundEnabled ? <Volume2 size={14.5} /> : <VolumeX size={14.5} />}
          </button>

          {/* Light / Dark Mode Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            aria-label={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            {theme === "light" ? <Moon size={14.5} /> : <Sun size={14.5} />}
          </button>

          {/* Manual Refresh */}
          <button
            type="button"
            onClick={() => void loadBoardData({ manual: true })}
            disabled={refreshing}
            title="Refresh fulfillment board"
            aria-label="Refresh fulfillment board"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw size={14.5} className={refreshing ? "animate-spin" : ""} />
          </button>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            className="hidden size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink sm:inline-flex"
          >
            {isFullscreen ? <Minimize2 size={14.5} /> : <Maximize2 size={14.5} />}
          </button>

          {/* Compact Back to Console / Warehouse Hub Icon Button */}
          <a
            href={isWarehouseHub ? "/inventory/warehouses" : "/orders"}
            title={isWarehouseHub ? "Back to Warehouse Hub" : "Back to Orders"}
            aria-label={isWarehouseHub ? "Back to Warehouse Hub" : "Back to Orders"}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-accent/50 hover:bg-surface-muted hover:text-ink"
          >
            <ArrowLeft size={14.5} />
          </a>
        </div>
      </header>

      {/* =====================================================================
          ROW 2: SINGLE-LINE FILTER & DEPARTMENT BAR
         ===================================================================== */}
      <div className="flex shrink-0 items-center justify-between gap-2 overflow-x-auto border-b border-line bg-surface/95 px-4 py-1.5 lg:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {/* Mobile Search Input */}
          <div className="relative w-40 shrink-0 md:hidden">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              placeholder="Search..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-7.5 w-full rounded-xl border border-line bg-surface-muted pl-7.5 pr-6 text-[11.5px] font-medium text-ink placeholder:text-faint outline-none focus:border-accent"
            />
          </div>

          {/* Kiosk Pickup Filter (ONLY on Retail Stores with show_kiosk_pickup === true) */}
          {kioskPickupEnabled ? (
            <div className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-line bg-surface-muted p-0.5">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "online", label: "Online" },
                  { id: "kiosk", label: "Kiosk" },
                ] as const
              ).map((tab) => {
                const active = channelScope === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setChannelScope(tab.id)}
                    className={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-semibold whitespace-nowrap transition ${
                      active
                        ? "bg-surface text-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    {tab.id === "online" ? <Globe size={11} /> : tab.id === "kiosk" ? <ShoppingBag size={11} /> : null}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Quick Filter Chips: All | Prepaid | COD | Urgent */}
          <div className="inline-flex shrink-0 items-center gap-1">
            {(
              [
                { id: "all" as const, label: "All", count: quickCounts.all, dotClass: "", title: "All orders" },
                { id: "prepaid" as const, label: "Prepaid", count: quickCounts.prepaid, dotClass: "bg-emerald-500", title: "Prepaid online orders" },
                { id: "cod" as const, label: "COD", count: quickCounts.cod, dotClass: "bg-amber-500", title: "Cash on Delivery orders" },
                { id: "urgent" as const, label: "Urgent", count: quickCounts.urgent, dotClass: "bg-rose-500", title: "Urgent / SLA (>20 min)" },
              ] as const
            ).map((chip) => {
              const active = quickFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  title={chip.title}
                  onClick={() => setQuickFilter(chip.id)}
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-semibold whitespace-nowrap transition ${
                    active
                      ? "border-accent bg-accent-soft text-accent-strong"
                      : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  {chip.dotClass ? <span className={`size-1.5 rounded-full ${chip.dotClass}`} /> : null}
                  <span>{chip.label}</span>
                  <span
                    className={`rounded-md px-1 py-0.2 text-[10px] font-bold tabular-nums ${
                      active ? "bg-accent text-accent-ink" : "bg-surface-muted text-muted"
                    }`}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}

            {/* Compact Icon + Count Toggle for Orders Older Than 12h */}
            <button
              type="button"
              onClick={() => setShowOlder((v) => !v)}
              title={showOlder ? "Showing orders older than 12h (click to hide)" : "Show orders older than 12 hours"}
              className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap transition ${
                showOlder
                  ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300"
                  : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <Clock size={12} />
              <span>&gt;12h</span>
              {olderHiddenCount > 0 ? (
                <span className="rounded-md bg-surface-muted px-1 py-0.2 text-[10px] font-bold tabular-nums text-muted">
                  {olderHiddenCount}
                </span>
              ) : null}
            </button>
          </div>

          {/* Grid Stage Filter Pills (shown only in Grid mode) */}
          {viewMode === "grid" ? (
            <>
              <span className="h-4 w-px shrink-0 bg-line" />
              <div className="inline-flex shrink-0 items-center gap-1">
                {(
                  [
                    { id: "all" as const, label: "All" },
                    { id: "incoming" as const, label: `New (${incomingOrders.length})` },
                    { id: "packing" as const, label: `Packing (${packingOrders.length})` },
                    { id: "ready" as const, label: `Ready (${readyOrders.length})` },
                    { id: "dispatched" as const, label: `Done (${dispatchedOrders.length})` },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStageFilter(st.id)}
                    className={`inline-flex h-7 cursor-pointer items-center rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap transition ${
                      stageFilter === st.id
                        ? "border-accent bg-accent-btn text-accent-ink"
                        : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {/* Department Filter Tabs (Shown when >1 department exists, or compact single dept badge) */}
          {warehouseDepts.length > 1 ? (
            <>
              <span className="h-4 w-px shrink-0 bg-line" />
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDepartmentFilter("all")}
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-semibold whitespace-nowrap transition ${
                    departmentFilter === "all"
                      ? "border-accent bg-accent-btn text-accent-ink shadow-2xs"
                      : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  <span>All Depts</span>
                  <span
                    className={`rounded-md px-1 py-0.2 text-[10px] font-bold tabular-nums ${
                      departmentFilter === "all" ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
                    }`}
                  >
                    {departmentCounts.all ?? 0}
                  </span>
                </button>

                {warehouseDepts.map((dept) => {
                  const active = departmentFilter === dept.id;
                  const count = departmentCounts[dept.id] ?? 0;
                  return (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => setDepartmentFilter(dept.id)}
                      className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-semibold whitespace-nowrap transition ${
                        active
                          ? "border-accent bg-accent-btn text-accent-ink shadow-2xs"
                          : "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                      }`}
                    >
                      <span>{dept.counter_name || dept.name}</span>
                      <span
                        className={`rounded-md px-1 py-0.2 text-[10px] font-bold tabular-nums ${
                          active ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-muted"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {/* Right: 4-Stage Live Queue Pace Strip */}
        <div className="hidden shrink-0 items-center gap-1.5 text-[11px] font-semibold 2xl:flex">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-sky-700 tabular-nums dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
            <span className="size-1.5 rounded-full bg-sky-600" />
            {incomingOrders.length} Incoming
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-amber-700 tabular-nums dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
            <span className="size-1.5 rounded-full bg-amber-600" />
            {packingOrders.length} Packing
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2 py-1 text-violet-700 tabular-nums dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300">
            <span className="size-1.5 rounded-full bg-violet-600" />
            {readyOrders.length} Ready
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700 tabular-nums dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-600" />
            {dispatchedOrders.length} Dispatched
          </span>
        </div>
      </div>

      {/* =====================================================================
          MAIN BOARD: 4-COLUMN FULFILLMENT KANBAN OR COMPACT GRID
         ===================================================================== */}
      <main className="min-h-0 flex-1 overflow-y-auto p-3.5 lg:p-4">
        {loadingOrders ? (
          <div className="flex h-full items-center justify-center">
            <div className="flex flex-col items-center gap-2.5 text-muted">
              <RefreshCw size={22} className="animate-spin text-accent" />
              <span className="text-xs font-semibold">Loading online fulfillment orders...</span>
            </div>
          </div>
        ) : viewMode === "columns" ? (
          <div className="grid h-full min-h-[540px] grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
            <BoardColumn
              id="col-incoming"
              title="Incoming"
              subtitle="New & Accepted"
              count={incomingOrders.length}
              icon={Inbox}
              tone="sky"
            >
              {incomingOrders.length === 0 ? (
                <EmptyColumn
                  icon={Inbox}
                  title="No incoming orders"
                  description="New online orders waiting to be accepted or packed appear here."
                />
              ) : (
                incomingOrders.map((o) => renderCard(o))
              )}
            </BoardColumn>

            <BoardColumn
              id="col-packing"
              title="Packing"
              subtitle="Pick & Verify Items"
              count={packingOrders.length}
              icon={Package}
              tone="amber"
            >
              {packingOrders.length === 0 ? (
                <EmptyColumn
                  icon={Package}
                  title="Nothing in packing"
                  description="Orders currently being picked and bagged show up here."
                />
              ) : (
                packingOrders.map((o) => renderCard(o))
              )}
            </BoardColumn>

            <BoardColumn
              id="col-ready"
              title="Ready for Dispatch"
              subtitle="Staged & Driver Handoff"
              count={readyOrders.length}
              icon={PackageCheck}
              tone="violet"
            >
              {readyOrders.length === 0 ? (
                <EmptyColumn
                  icon={PackageCheck}
                  title="No bags staged"
                  description="Packed orders waiting for driver assignment or pickup appear here."
                />
              ) : (
                readyOrders.map((o) => renderCard(o))
              )}
            </BoardColumn>

            <BoardColumn
              id="col-dispatched"
              title={showOlder ? "Dispatched (All)" : "Dispatched (Last 12h)"}
              subtitle="Out for Delivery & Completed"
              count={dispatchedOrders.length}
              icon={Truck}
              tone="emerald"
            >
              {dispatchedOrders.length === 0 ? (
                <EmptyColumn
                  icon={Truck}
                  title="No recent dispatches"
                  description="Orders handed to drivers or picked up in the last 12 hours appear here."
                />
              ) : (
                dispatchedOrders.map((o) => renderCard(o))
              )}
            </BoardColumn>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-start gap-3.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {gridOrders.length === 0 ? (
              <div className="col-span-full py-16">
                <EmptyColumn
                  icon={Box}
                  title="No matching orders"
                  description="Adjust your search or filters to view fulfillment orders."
                />
              </div>
            ) : (
              gridOrders.map((o) => renderCard(o))
            )}
          </div>
        )}
      </main>

      {/* =====================================================================
          MODAL 1: ESTIMATED DELIVERY DATE (@selfx/ui <DatePicker />)
         ===================================================================== */}
      {estModalOrder ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !savingEstDelivery && setEstModalOrder(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Calendar size={18} />
                </span>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-ink">
                    Estimated Delivery Date
                  </h2>
                  <p className="text-xs text-muted">
                    {estModalOrder.number} · {estModalOrder.customer_name || "Customer"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setEstModalOrder(null)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">Delivery Date</label>
                <DatePicker
                  value={estDateValue}
                  onChange={setEstDateValue}
                  placeholder="Choose estimated delivery date"
                  allowClear={false}
                />
              </div>

              <div>
                <label htmlFor="est-delivery-note" className="mb-1.5 block text-xs font-semibold text-ink">
                  Promise Note / Slot Label (Optional)
                </label>
                <input
                  id="est-delivery-note"
                  type="text"
                  value={estNoteValue}
                  onChange={(e) => setEstNoteValue(e.target.value)}
                  maxLength={240}
                  placeholder="e.g. Evening slot 5 PM – 8 PM, fragile item"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink placeholder:text-faint outline-none focus:border-accent"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface-muted/60 px-3 py-2.5 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={estNotifyCustomer}
                  onChange={(e) => setEstNotifyCustomer(e.target.checked)}
                />
                <span>Notify customer about updated delivery estimate</span>
              </label>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setEstModalOrder(null)} disabled={savingEstDelivery}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => void handleSaveEstDelivery()} disabled={savingEstDelivery}>
                {savingEstDelivery ? "Saving..." : "Save Estimate"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 2: REJECT ORDER CONFIRMATION
         ===================================================================== */}
      {rejectModalOrder ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !rejectSubmitting && setRejectModalOrder(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300">
                  <XCircle size={18} />
                </span>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-ink">Reject Order</h2>
                  <p className="text-xs text-muted">
                    {rejectModalOrder.number} · {formatInr(rejectModalOrder.total_paise || 0)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setRejectModalOrder(null)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {REJECT_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition ${
                      rejectReason === preset
                        ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300"
                        : "border-line bg-surface-muted text-muted hover:text-ink"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div>
                <label htmlFor="reject-reason-input" className="mb-1 block text-xs font-semibold text-ink">
                  Rejection Reason
                </label>
                <textarea
                  id="reject-reason-input"
                  rows={2}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Enter reason for rejecting this order..."
                  className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-[13px] text-ink placeholder:text-faint outline-none focus:border-rose-500"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setRejectModalOrder(null)} disabled={rejectSubmitting}>
                Keep Order
              </Button>
              <Button variant="danger" onClick={() => void handleConfirmReject()} disabled={rejectSubmitting}>
                {rejectSubmitting ? "Rejecting..." : "Confirm Reject"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 3: LINE ITEM OOS / SUBSTITUTION PICKER
         ===================================================================== */}
      {pickExceptionTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !pickExceptionSubmitting && setPickExceptionTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
                  <AlertTriangle size={18} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold tracking-tight text-ink">Item Pick Exception</h2>
                  <p className="truncate text-xs text-muted">
                    {pickExceptionTarget.line.qty}× {pickExceptionTarget.line.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setPickExceptionTarget(null)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "unavailable" as const, label: "Out of Stock", tone: "rose" },
                  { id: "substituted" as const, label: "Substitute", tone: "amber" },
                  { id: "damaged" as const, label: "Damaged", tone: "rose" },
                ] as const
              ).map((opt) => {
                const active = pickExceptionMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPickExceptionMode(opt.id)}
                    className={`h-9 cursor-pointer rounded-xl border text-xs font-semibold transition ${
                      active
                        ? opt.tone === "amber"
                          ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
                          : "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300"
                        : "border-line bg-surface-muted text-muted hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 space-y-3">
              {pickExceptionMode === "substituted" ? (
                <>
                  <div>
                    <label htmlFor="sub-search-input" className="mb-1 block text-xs font-semibold text-ink">
                      Search Replacement Item in Catalog
                    </label>
                    <div className="relative">
                      <Search size={13.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                      <input
                        id="sub-search-input"
                        type="text"
                        value={subCatalogQuery}
                        onChange={(e) => setSubCatalogQuery(e.target.value)}
                        placeholder="Search by product name or SKU..."
                        className="h-9.5 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent"
                      />
                    </div>
                    {subCatalogLoading ? (
                      <p className="mt-1.5 text-[11px] text-muted">Searching inventory...</p>
                    ) : subCatalogResults.length > 0 ? (
                      <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-line bg-surface-muted p-1.5">
                        {subCatalogResults.map((item) => {
                          const selected = substituteItemId === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setSubstituteItemId(item.id);
                                setSubstituteName(item.name);
                              }}
                              className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                                selected
                                  ? "bg-accent text-accent-ink font-semibold"
                                  : "bg-surface text-ink hover:bg-accent-soft"
                              }`}
                            >
                              <span className="truncate">
                                {item.name}
                                {item.sku ? <span className="ml-1.5 font-mono text-[10px] opacity-75">{item.sku}</span> : null}
                              </span>
                              {item.selling_price_paise != null ? (
                                <span className="shrink-0 font-mono text-[11px] tabular-nums">
                                  {formatInr(item.selling_price_paise)}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <label htmlFor="sub-name-input" className="mb-1 block text-xs font-semibold text-ink">
                      Substitute Item Name
                    </label>
                    <input
                      id="sub-name-input"
                      type="text"
                      value={substituteName}
                      onChange={(e) => {
                        setSubstituteName(e.target.value);
                        if (!e.target.value.trim()) setSubstituteItemId(null);
                      }}
                      placeholder="e.g. Organic Whole Milk 1L"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent"
                    />
                  </div>
                </>
              ) : null}

              <div>
                <label htmlFor="pick-exception-note" className="mb-1 block text-xs font-semibold text-ink">
                  Packer Note (Optional)
                </label>
                <input
                  id="pick-exception-note"
                  type="text"
                  value={pickExceptionNote}
                  onChange={(e) => setPickExceptionNote(e.target.value)}
                  placeholder="e.g. Bin empty, customer approved substitute"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setPickExceptionTarget(null)} disabled={pickExceptionSubmitting}>
                Cancel
              </Button>
              <Button
                variant={pickExceptionMode === "substituted" ? "primary" : "danger"}
                onClick={() => void handleSubmitPickException()}
                disabled={pickExceptionSubmitting}
              >
                {pickExceptionSubmitting
                  ? "Saving..."
                  : pickExceptionMode === "substituted"
                    ? "Save Substitute"
                    : pickExceptionMode === "damaged"
                      ? "Mark Damaged"
                      : "Mark Out of Stock"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 4: ASSIGN / CHANGE DRIVER (GET /api/v1/delivery/drivers)
         ===================================================================== */}
      {driverModalOrder ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => !assigningDriverId && setDriverModalOrder(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Bike size={18} />
                </span>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-ink">
                    {driverModalOrder.delivery_staff_id ? "Change Delivery Driver" : "Assign Delivery Driver"}
                  </h2>
                  <p className="text-xs text-muted">
                    {driverModalOrder.number} · {driverModalOrder.customer_name || "Customer"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setDriverModalOrder(null)}
                className="flex size-8 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="relative mt-4">
              <Search size={13.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={driverSearch}
                onChange={(e) => setDriverSearch(e.target.value)}
                placeholder="Search driver by name, phone, vehicle..."
                className="h-9.5 w-full rounded-xl border border-line bg-surface-muted pl-8 pr-3 text-xs text-ink placeholder:text-faint outline-none focus:border-accent focus:bg-surface"
              />
            </div>

            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-0.5">
              {driversLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                  <RefreshCw size={14} className="animate-spin text-accent" />
                  <span>Loading drivers...</span>
                </div>
              ) : filteredDrivers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-surface-muted/40 py-8 text-center">
                  <p className="text-xs font-semibold text-ink">No delivery drivers available</p>
                  <p className="mt-1 text-[11px] text-muted">Add drivers in Delivery Desk to assign dispatches.</p>
                </div>
              ) : (
                filteredDrivers.map((driver) => {
                  const name = driver.name || driver.display_name || "Driver";
                  const isAssigned = driverModalOrder.delivery_staff_id === driver.id;
                  const isBusy = assigningDriverId === driver.id;
                  return (
                    <button
                      key={driver.id}
                      type="button"
                      disabled={Boolean(assigningDriverId)}
                      onClick={() => void handleAssignDriver(driver)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        isAssigned
                          ? "border-accent bg-accent-soft/70"
                          : "border-line bg-surface hover:border-accent/50 hover:bg-surface-muted/60"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                            isAssigned ? "bg-accent text-accent-ink" : "bg-surface-muted text-ink"
                          }`}
                        >
                          {name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-ink">{name}</span>
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                driver.is_online !== false ? "bg-emerald-500" : "bg-slate-400"
                              }`}
                              title={driver.is_online !== false ? "Online" : "Offline"}
                            />
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                            {driver.phone ? <span>{driver.phone}</span> : null}
                            {driver.vehicle_type || driver.vehicle ? (
                              <span>· {driver.vehicle_type || driver.vehicle}</span>
                            ) : null}
                            {driver.vehicle_number ? (
                              <span className="font-mono">{driver.vehicle_number}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {isBusy ? (
                          <RefreshCw size={14} className="animate-spin text-accent" />
                        ) : isAssigned ? (
                          <span className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-ink">
                            Assigned
                          </span>
                        ) : (
                          <span className="rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-muted tabular-nums">
                            {driver.active_orders_count ?? 0} active
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex justify-end">
              <Button variant="secondary" onClick={() => setDriverModalOrder(null)} disabled={Boolean(assigningDriverId)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =====================================================================
          MODAL 5 & 6: WHY THIS LOCATION? & REASSIGN FULFILLMENT LOCATION
         ===================================================================== */}
      <RoutingDecisionModal
        open={Boolean(routingModalOrder)}
        onClose={() => setRoutingModalOrder(null)}
        order={routingModalOrder}
        canReassign={Boolean(
          canManageOrders &&
            routingModalOrder &&
            !isKioskOrder(routingModalOrder) &&
            (resolveOrderColumn(routingModalOrder) === "incoming" ||
              resolveOrderColumn(routingModalOrder) === "packing"),
        )}
        onRequestReassign={() => {
          if (routingModalOrder) setReassignModalOrder(routingModalOrder);
        }}
      />

      <ReassignLocationModal
        open={Boolean(reassignModalOrder)}
        onClose={() => setReassignModalOrder(null)}
        order={reassignModalOrder}
        onReassigned={async () => {
          notifySyncChannel();
          await loadBoardData({ manual: true });
        }}
      />

      {/* =====================================================================
          DRAWER: WAREHOUSE PRINTERS & PRINT QUEUE
         ===================================================================== */}
      {printerDrawerOpen ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/45"
          onClick={() => setPrinterDrawerOpen(false)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-accent-ink">
                  <Printer size={17} />
                </span>
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                    {isWarehouseHub ? "Warehouse Printers & Queue" : "Store Printers & Queue"}
                  </h2>
                  <p className="text-[11.5px] text-muted">{activeLocationTitle}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    void loadBoardData({ manual: true });
                    void loadPrintJobs(storeId);
                  }}
                  title="Refresh printers & queue"
                  className="flex size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                >
                  <RefreshCw size={14} className={loadingPrintJobs ? "animate-spin" : ""} />
                </button>
                <button
                  type="button"
                  onClick={() => setPrinterDrawerOpen(false)}
                  aria-label="Close printer drawer"
                  className="flex size-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Drawer Scroll Body */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
              {/* Printer Failover Alerts (Last 30 Minutes) */}
              {activeFailoverAlerts.length > 0 ? (
                <section className="space-y-2" aria-label="Printer failover alerts">
                  {activeFailoverAlerts.map((alert) => {
                    const reroutedPrinter = alert.toPrinterId
                      ? printers.find((p) => p.id === alert.toPrinterId)?.name
                      : null;
                    return (
                      <div
                        key={alert.key}
                        role="alert"
                        className="flex items-start justify-between gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-900 shadow-2xs dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <AlertTriangle
                            size={15}
                            className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-md bg-amber-200/70 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-amber-950 dark:bg-amber-400/20 dark:text-amber-200">
                                Failover Alert
                              </span>
                              <span className="text-[10.5px] font-medium opacity-80">
                                {formatRelativeTime(alert.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-xs font-semibold leading-snug">
                              {alert.message}
                            </p>
                            {alert.fromPrinterName || reroutedPrinter ? (
                              <p className="mt-0.5 text-[11px] opacity-85">
                                {alert.fromPrinterName ? `Primary: ${alert.fromPrinterName}` : null}
                                {alert.fromPrinterName && reroutedPrinter ? " → " : null}
                                {reroutedPrinter ? `Backup: ${reroutedPrinter}` : null}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => dismissFailoverAlert(alert.jobIds)}
                          aria-label="Dismiss failover alert"
                          title="Dismiss alert"
                          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-amber-800/80 transition hover:bg-amber-200/60 hover:text-amber-950 dark:text-amber-200/80 dark:hover:bg-amber-400/20 dark:hover:text-amber-100"
                        >
                          <X size={13.5} />
                        </button>
                      </div>
                    );
                  })}
                </section>
              ) : null}

              {/* Registered Printers */}
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Registered Printers ({printers.length})
                  </h3>
                </div>
                {printers.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-line bg-surface-muted/50 p-4 text-center">
                    <WifiOff size={20} className="mx-auto text-muted" />
                    <p className="mt-2 text-xs font-semibold text-ink">No cloud printers registered</p>
                    <p className="mt-1 text-[11px] text-muted">
                      Print actions will fall back to this device&apos;s 80mm browser print dialog until a printer is linked.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {printers.map((printer) => {
                      const online = printer.is_active !== false && (printer.status || "").toLowerCase() === "online";
                      const paperOut = (printer.status || "").toLowerCase() === "paper_out";
                      const primaryDepts =
                        printer.assigned_departments ?? warehouseDepts.filter((d) => d.printer_id === printer.id);
                      const backupDepts =
                        printer.backup_departments ?? warehouseDepts.filter((d) => d.backup_printer_id === printer.id);
                      return (
                        <div
                          key={printer.id}
                          className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[13.5px] font-semibold text-ink">
                                  {printer.name}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    online
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                                      : paperOut
                                        ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                                        : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
                                  }`}
                                >
                                  {online ? <Wifi size={9.5} /> : <WifiOff size={9.5} />}
                                  {online ? "Online" : paperOut ? "Paper Out" : "Offline"}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-muted">
                                <span className="uppercase">{printer.transport}</span> ·{" "}
                                <span className="uppercase">{printer.driver}</span> · Heartbeat{" "}
                                <span className="font-mono">{formatRelativeTime(printer.last_heartbeat_at)}</span>
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={testingPrinterId === printer.id}
                              onClick={() => void handleTestPrint(printer)}
                              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-line bg-surface-muted px-2.5 text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:bg-accent-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {testingPrinterId === printer.id ? (
                                <RefreshCw size={11.5} className="animate-spin" />
                              ) : (
                                <Printer size={11.5} />
                              )}
                              <span>Test Print</span>
                            </button>
                          </div>

                          {primaryDepts.length > 0 || backupDepts.length > 0 ? (
                            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-line pt-2">
                              {primaryDepts.map((d) => (
                                <span
                                  key={`primary-${d.id}`}
                                  className="inline-flex items-center rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-strong"
                                >
                                  {d.counter_name || d.name}
                                </span>
                              ))}
                              {backupDepts.map((d) => (
                                <span
                                  key={`backup-${d.id}`}
                                  title={
                                    d.counter_name && d.counter_name !== d.name
                                      ? `Failover backup printer for ${d.name} (${d.counter_name})`
                                      : `Failover backup printer for ${d.name}`
                                  }
                                  className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                                >
                                  Backup: {d.name || d.counter_name}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Recent Print Queue (Last 10) */}
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Recent Print Jobs (Last 10)
                  </h3>
                </div>
                {loadingPrintJobs && printJobs.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted">
                    <RefreshCw size={13.5} className="animate-spin text-accent" />
                    <span>Loading print queue...</span>
                  </div>
                ) : printJobs.length === 0 ? (
                  <div className="rounded-2xl border border-line bg-surface-muted/40 p-4 text-center text-xs text-muted">
                    No recent print jobs for this location.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {printJobs.map((job) => {
                      const st = (job.status || "").toLowerCase();
                      const printerName = printers.find((p) => p.id === job.printer_id)?.name;
                      const jobFailover = extractJobFailoverMeta(job);
                      return (
                        <div
                          key={job.id}
                          className="flex items-start justify-between gap-2.5 rounded-xl border border-line bg-surface p-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-ink">
                                {formatPrintPurpose(job)}
                              </span>
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                  st === "printed"
                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                    : st === "failed"
                                      ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                                      : "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
                                }`}
                              >
                                {st}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[10.5px] text-muted">
                              {printerName ? `${printerName} · ` : ""}
                              {formatRelativeTime(job.created_at)}
                            </p>
                            {jobFailover ? (
                              <p className="mt-1 flex items-center gap-1 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                                <AlertTriangle size={10.5} className="shrink-0" />
                                <span className="truncate">{jobFailover.message}</span>
                              </p>
                            ) : null}
                            {job.failure_reason ? (
                              <p className="mt-1 text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                                {job.failure_reason}
                              </p>
                            ) : null}
                          </div>

                          {st === "failed" ? (
                            <button
                              type="button"
                              disabled={retryingJobId === job.id}
                              onClick={() => void handleRetryPrintJob(job)}
                              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
                            >
                              <RotateCcw size={11} className={retryingJobId === job.id ? "animate-spin" : ""} />
                              <span>Retry</span>
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Explicit Local Browser Print Fallback Toggle */}
              <section className="rounded-2xl border border-line bg-surface-muted/50 p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-ink">Local Browser Print Fallback</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      Only for workstations without a registered Print Agent. Auto-opens the 80mm browser print dialog when new incoming orders arrive.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={browserFallbackAutoPrint}
                    aria-label="Toggle Local Browser Print Fallback"
                    onClick={toggleBrowserFallbackAutoPrint}
                    className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                      browserFallbackAutoPrint ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`size-5 rounded-full bg-white shadow-xs transition-transform ${
                        browserFallbackAutoPrint ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </section>
            </div>

            {/* Drawer Footer: Manage Printers Link (Gated strictly by settings.printer!) */}
            {canManagePrinters ? (
              <div className="border-t border-line px-5 py-3.5">
                <a
                  href={`/printers?store_id=${encodeURIComponent(storeId)}`}
                  className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink transition hover:bg-accent-hover"
                >
                  <Printer size={14} />
                  <span>Manage Printers &amp; Routing</span>
                  <ExternalLink size={12.5} />
                </a>
              </div>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================================
// Subcomponent: 4-Col Board Column Container
// ============================================================================

function BoardColumn({
  id,
  title,
  subtitle,
  count,
  icon: Icon,
  tone,
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  count: number;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone: "sky" | "amber" | "violet" | "emerald";
  children: React.ReactNode;
}) {
  const styles = {
    sky: {
      topBar: "bg-sky-600",
      iconWrap:
        "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300",
      countPill: "bg-sky-600 text-white",
    },
    amber: {
      topBar: "bg-amber-600",
      iconWrap:
        "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
      countPill: "bg-amber-600 text-white",
    },
    violet: {
      topBar: "bg-accent",
      iconWrap:
        "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300",
      countPill: "bg-accent text-accent-ink",
    },
    emerald: {
      topBar: "bg-emerald-600",
      iconWrap:
        "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
      countPill: "bg-emerald-600 text-white",
    },
  }[tone];

  return (
    <section
      id={id}
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs"
    >
      <div className={`h-1 w-full shrink-0 ${styles.topBar}`} />
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`flex size-8 shrink-0 items-center justify-center rounded-xl border ${styles.iconWrap}`}>
            <Icon size={15} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-ink">{title}</h2>
            <p className="truncate text-[10.5px] text-muted">{subtitle}</p>
          </div>
        </div>
        <span
          className={`flex h-6.5 min-w-6.5 shrink-0 items-center justify-center rounded-lg px-2 font-mono text-[11.5px] font-bold tabular-nums ${styles.countPill}`}
        >
          {count}
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-bg/50 p-3">{children}</div>
    </section>
  );
}

// ============================================================================
// Subcomponent: Fulfillment Order Card
// ============================================================================

function FulfillmentOrderCard({
  order,
  column,
  busy,
  canManageOrders,
  canPickLines,
  canDispatch,
  activeDepartmentName,
  totalOrderLines,
  showLineDepartments,
  sellingStoreName,
  pickingLineKeys,
  onAcceptAndPack,
  onAcceptOnly,
  onReject,
  onStartPacking,
  onMarkReady,
  onRevertToAccepted,
  onRevertToPacking,
  onAssignDriver,
  onHandOverToDriver,
  onMarkPickedUp,
  onRecallToReady,
  onEditEstDelivery,
  onInspectRouting,
  onReassignLocation,
  onToggleLinePick,
  onOpenPickException,
  onPrint,
}: {
  order: DisplayOrder;
  column: FulfillmentColumn;
  busy: boolean;
  canManageOrders: boolean;
  canPickLines: boolean;
  canDispatch: boolean;
  activeDepartmentName?: string;
  totalOrderLines: number;
  showLineDepartments: boolean;
  sellingStoreName: string | null;
  pickingLineKeys: Record<string, boolean>;
  onAcceptAndPack: () => void;
  onAcceptOnly: () => void;
  onReject: () => void;
  onStartPacking: () => void;
  onMarkReady: () => void;
  onRevertToAccepted: () => void;
  onRevertToPacking: () => void;
  onAssignDriver: () => void;
  onHandOverToDriver: () => void;
  onMarkPickedUp: () => void;
  onRecallToReady: () => void;
  onEditEstDelivery: () => void;
  onInspectRouting: () => void;
  onReassignLocation: () => void;
  onToggleLinePick: (line: OrderLine, idx: number) => void;
  onOpenPickException: (line: OrderLine, idx: number) => void;
  onPrint: (mode: "store_copy" | "customer_receipt" | "a4_pdf") => void;
}) {
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const printMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!printMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!printMenuRef.current?.contains(e.target as Node)) {
        setPrintMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPrintMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [printMenuOpen]);

  const status = (order.status || "").toLowerCase();
  const token = plainToken(order.token_number, order.token_display || order.display_token);
  const cod = isCodOrder(order);
  const prepaid = isPrepaidPaid(order);
  const promise = formatPromiseLabel(order);
  const addressSnippet = buildAddressSnippet(order);
  const lines = order.lines || [];
  const isKiosk = isKioskOrder(order);
  const routingSummary = !isKiosk ? getRoutingSummary(order) : null;

  // Pick progress for Column 2 (Packing) & summary for Column 3 (Ready)
  const pickedCount = lines.filter((l) => {
    const r = (l.pick_result || "").toLowerCase();
    return r === "picked" || r === "substituted";
  }).length;
  const oosCount = lines.filter((l) => {
    const r = (l.pick_result || "").toLowerCase();
    return r === "unavailable" || r === "damaged";
  }).length;
  const totalLines = lines.length;
  const pickPct = totalLines > 0 ? Math.round(((pickedCount + oosCount) / totalLines) * 100) : 0;

  // Compact Dispatched Card (Column 4)
  if (column === "dispatched") {
    const statusLabel =
      status === "delivered"
        ? "Delivered"
        : status === "picked_up" || status === "completed"
          ? "Picked Up"
          : status === "arrived"
            ? "Arrived"
            : "Out for Delivery";
    return (
      <article className="rounded-2xl border border-line bg-surface p-3 shadow-2xs transition hover:border-emerald-300 dark:hover:border-emerald-500/40">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {token ? (
              <span className="inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-600 px-1.5 font-mono text-xs font-bold text-white tabular-nums">
                #{token}
              </span>
            ) : null}
            <div className="min-w-0">
              <a
                href={`/orders/${order.id}`}
                className="block truncate text-[13.5px] font-bold tracking-tight text-ink hover:text-accent hover:underline"
              >
                {order.number}
              </a>
              <p className="truncate text-[11px] text-muted">
                {order.customer_name || "Customer"} · {order.items_count ?? lines.length} items ·{" "}
                <span className="font-semibold text-ink tabular-nums">{formatInr(order.total_paise || 0)}</span>
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
            {statusLabel}
          </span>
        </div>

        {/* Driver + Frozen Timestamp + Compact Routing Badge */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted px-2 py-0.5 font-medium text-muted">
              <Clock size={10.5} />
              {formatFrozenTimestamp(order)}
            </span>
            {!isKiosk && (routingSummary?.distanceLabel || routingSummary?.hasLog) ? (
              <button
                type="button"
                onClick={onInspectRouting}
                title="Why this location? View routing decision"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-accent/30 bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
              >
                {routingSummary.distanceLabel ? <Navigation size={9.5} /> : <Route size={9.5} />}
                <span>{routingSummary.distanceLabel ?? "Routing"}</span>
              </button>
            ) : null}
          </div>
          {order.delivery_staff_name ? (
            <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
              <Bike size={10.5} className="shrink-0" />
              <span className="truncate">{order.delivery_staff_name}</span>
            </span>
          ) : null}
        </div>

        {/* Compact Footer Actions: Reprint | View | Recall (only for out_for_delivery) */}
        <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-line pt-2">
          <div className="relative" ref={printMenuRef}>
            <button
              type="button"
              onClick={() => setPrintMenuOpen((v) => !v)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
            >
              <Printer size={11.5} />
              <span>Reprint</span>
              <ChevronDown size={11} />
            </button>
            {printMenuOpen ? (
              <PrintSplitPopover
                hasSaleId={Boolean(order.sale_id)}
                onSelect={(m) => {
                  setPrintMenuOpen(false);
                  onPrint(m);
                }}
              />
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {status === "out_for_delivery" && canManageOrders ? (
              <button
                type="button"
                disabled={busy}
                onClick={onRecallToReady}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
              >
                <RotateCcw size={10.5} />
                <span>Recall</span>
              </button>
            ) : null}
            <a
              href={`/orders/${order.id}`}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink transition hover:bg-surface-muted"
            >
              <span>View</span>
              <ExternalLink size={10.5} />
            </a>
          </div>
        </div>
      </article>
    );
  }

  // Active Columns (Incoming / Packing / Ready for Dispatch)
  const tokenToneClass =
    column === "incoming"
      ? "bg-sky-600 text-white"
      : column === "packing"
        ? "bg-amber-600 text-white"
        : "bg-accent text-accent-ink";

  const statusMicroBadge =
    status === "placed"
      ? { label: "New", cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300" }
      : status === "accepted"
        ? { label: "Accepted", cls: "border-sky-200 bg-surface-muted text-sky-700 dark:border-sky-500/30 dark:text-sky-300" }
        : status === "packing"
          ? { label: "Packing", cls: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300" }
          : status === "partner_assigned"
            ? { label: "Driver Assigned", cls: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300" }
            : status === "ready_for_pickup"
              ? { label: "Ready for Pickup", cls: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300" }
              : { label: "Ready", cls: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300" };

  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs transition hover:border-accent/40">
      {/* Card Header */}
      <div className="border-b border-line bg-surface-muted/40 px-3.5 py-2.5">
        {/* Top Row: Status + Fulfillment + Live SLA Timer + Print Split Trigger */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${statusMicroBadge.cls}`}>
              {statusMicroBadge.label}
            </span>
            <span className="inline-flex items-center gap-1 truncate text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              {isKioskOrder(order) ? (
                <>
                  <ShoppingBag size={11} className="shrink-0 text-accent" />
                  <span>Kiosk</span>
                </>
              ) : order.fulfillment === "pickup" ? (
                <>
                  <ShoppingBag size={11} className="shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>Pickup</span>
                </>
              ) : (
                <>
                  <Truck size={11} className="shrink-0 text-sky-600 dark:text-sky-400" />
                  <span>Delivery</span>
                </>
              )}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <ActiveSlaTimer timestamp={order.created_at} />
            <div className="relative" ref={printMenuRef}>
              <button
                type="button"
                onClick={() => setPrintMenuOpen((v) => !v)}
                title="Print Packing Slip, Customer Invoice, or A4 Tax Invoice PDF"
                aria-label="Print options"
                className="inline-flex h-6.5 cursor-pointer items-center gap-0.5 rounded-lg border border-line bg-surface px-1.5 text-muted transition hover:border-accent/50 hover:text-ink"
              >
                <Printer size={12} />
                <ChevronDown size={10.5} />
              </button>
              {printMenuOpen ? (
                <PrintSplitPopover
                  alignRight
                  hasSaleId={Boolean(order.sale_id)}
                  onSelect={(m) => {
                    setPrintMenuOpen(false);
                    onPrint(m);
                  }}
                />
              ) : null}
            </div>
          </div>
        </div>

        {/* Second Row: Token + Order # + Payment Pill */}
        <div className="mt-2 flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {token ? (
              <span className={`inline-flex h-9 min-w-9 shrink-0 flex-col items-center justify-center rounded-xl px-1.5 leading-none shadow-2xs ${tokenToneClass}`}>
                <span className="text-[7px] font-bold uppercase tracking-wider opacity-80">Token</span>
                <span className="font-mono text-[14px] font-extrabold tabular-nums">{token}</span>
              </span>
            ) : null}
            <div className="min-w-0">
              <a
                href={`/orders/${order.id}`}
                className="block truncate text-[14.5px] font-bold tracking-tight text-ink hover:text-accent hover:underline"
              >
                {order.number}
              </a>
              <p className="text-[11px] font-semibold text-muted tabular-nums">
                {formatInr(order.total_paise || 0)} · {order.items_count ?? lines.length} items
              </p>
            </div>
          </div>

          {/* Payment Pill: PREPAID ✓ vs COD ₹... */}
          {cod ? (
            <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800 tabular-nums dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300">
              COD {formatInr(order.total_paise || 0)}
            </span>
          ) : prepaid ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300">
              <span>PREPAID</span>
              <Check size={10.5} strokeWidth={2.5} />
            </span>
          ) : (
            <span className="shrink-0 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-bold text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300">
              UNPAID
            </span>
          )}
        </div>

        {/* Third Row: Promise / Slot Badge + Inline Est. Delivery Chip + Selling Store + Active Dept */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
              promise.isExpress
                ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300"
                : "border-line bg-surface text-muted"
            }`}
          >
            {promise.isExpress ? <Zap size={10} /> : <Clock size={10} />}
            <span>{promise.label}</span>
          </span>

          {canManageOrders && order.fulfillment === "delivery" ? (
            <button
              type="button"
              onClick={onEditEstDelivery}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-accent transition hover:border-accent/50 hover:bg-accent-soft"
            >
              <Calendar size={10} />
              <span>Est. Delivery</span>
            </button>
          ) : null}

          {!isKiosk && (routingSummary?.distanceLabel || routingSummary?.hasLog) ? (
            <button
              type="button"
              onClick={onInspectRouting}
              title="Why this location? View routing decision"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-accent/30 bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
            >
              {routingSummary.distanceLabel ? <Navigation size={10} /> : <Route size={10} />}
              <span>{routingSummary.distanceLabel ?? "Routing"}</span>
            </button>
          ) : null}

          {sellingStoreName ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300">
              <Store size={10} />
              <span>Sold by: {sellingStoreName}</span>
            </span>
          ) : null}

          {activeDepartmentName ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300">
              {activeDepartmentName}
              {totalOrderLines > lines.length ? ` · ${lines.length}/${totalOrderLines}` : ""}
            </span>
          ) : null}
        </div>
      </div>

      {/* Customer & Address Block */}
      <div className="border-b border-line px-3.5 py-2 text-[11.5px]">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-ink">
            <User size={12} className="shrink-0 text-muted" />
            <span className="truncate">{order.customer_name || "Online Customer"}</span>
          </span>
          {order.customer_phone ? (
            <a
              href={`tel:${order.customer_phone}`}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[11px] font-medium text-muted hover:text-accent"
            >
              <Phone size={10.5} />
              <span>{order.customer_phone}</span>
            </a>
          ) : null}
        </div>
        {addressSnippet ? (
          <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-snug text-muted">
            <MapPin size={11.5} className="mt-0.5 shrink-0 text-faint" />
            <span className="line-clamp-2">{addressSnippet}</span>
          </p>
        ) : null}
      </div>

      {/* Delivery Instructions Callout */}
      {order.order_notes ? (
        <div className="flex items-start gap-1.5 border-b border-amber-200/80 bg-amber-50 px-3.5 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertCircle size={13} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{order.order_notes}</span>
        </div>
      ) : null}

      {/* Stage-Specific Body */}
      {column === "packing" ? (
        <div className="flex-1 px-3.5 py-3">
          {/* Live Pick Progress Bar */}
          <div className="mb-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-ink tabular-nums">
                {pickedCount} / {totalLines} items picked
              </span>
              {oosCount > 0 ? (
                <span className="text-[10.5px] font-bold text-rose-600 dark:text-rose-400">
                  {oosCount} OOS/Damaged
                </span>
              ) : (
                <span className="font-mono text-[10.5px] text-muted tabular-nums">{pickPct}%</span>
              )}
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                style={{ width: `${pickPct}%` }}
                className={`h-full rounded-full transition-all duration-200 ${
                  pickPct >= 100 ? "bg-emerald-600" : "bg-amber-500"
                }`}
              />
            </div>
          </div>

          {/* Persisted Pick Checklist */}
          <ul className="space-y-2">
            {lines.map((line, idx) => {
              const pr = (line.pick_result || "pending").toLowerCase();
              const isPicked = pr === "picked";
              const isOos = pr === "unavailable" || pr === "damaged";
              const isSub = pr === "substituted";
              const lineKey = `${order.id}:${line.id || idx}`;
              const isSavingLine = Boolean(pickingLineKeys[lineKey]);
              const binCode = line.bin_code || line.rack_code;

              return (
                <li
                  key={line.id || `${idx}-${line.name}`}
                  className={`rounded-xl border p-2 transition ${
                    isPicked
                      ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/25 dark:bg-emerald-500/10"
                      : isOos
                        ? "border-rose-200 bg-rose-50/60 dark:border-rose-500/25 dark:bg-rose-500/10"
                        : isSub
                          ? "border-amber-200 bg-amber-50/60 dark:border-amber-500/25 dark:bg-amber-500/10"
                          : "border-line bg-surface"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      disabled={isSavingLine || !canPickLines}
                      onClick={() => onToggleLinePick(line, idx)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-left disabled:cursor-not-allowed"
                    >
                      <span
                        className={`mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                          isPicked
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : isSub
                              ? "border-amber-600 bg-amber-600 text-white"
                              : isOos
                                ? "border-rose-500 bg-rose-500 text-white"
                                : "border-line bg-surface text-transparent hover:border-accent"
                        }`}
                      >
                        {isSavingLine ? (
                          <RefreshCw size={10} className="animate-spin text-current" />
                        ) : isOos ? (
                          <X size={11} strokeWidth={2.5} />
                        ) : (
                          <Check size={11} strokeWidth={2.5} />
                        )}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.2 font-mono text-[11px] font-bold text-ink tabular-nums">
                            {line.qty}×
                          </span>
                          <span
                            className={`text-[12.5px] font-semibold leading-snug ${
                              isPicked || isOos ? "line-through text-muted" : "text-ink"
                            }`}
                          >
                            {line.name}
                          </span>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {line.sku ? (
                            <span className="font-mono text-[10px] text-muted">SKU: {line.sku}</span>
                          ) : null}
                          {binCode ? (
                            <span className="inline-flex items-center gap-0.5 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.2 font-mono text-[10px] font-bold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300">
                              <MapPin size={9} />
                              {binCode}
                            </span>
                          ) : null}
                          {showLineDepartments && line.counter_name ? (
                            <span className="rounded bg-surface-muted px-1.5 py-0.2 text-[9.5px] font-semibold text-muted">
                              {line.counter_name}
                            </span>
                          ) : null}
                          {isOos ? (
                            <span className="rounded bg-rose-600 px-1.5 py-0.2 text-[9.5px] font-bold uppercase text-white">
                              {pr === "damaged" ? "Damaged" : "OOS"}
                            </span>
                          ) : null}
                          {isSub ? (
                            <span className="rounded bg-amber-600 px-1.5 py-0.2 text-[9.5px] font-bold text-white">
                              Sub{line.substitute_name ? `: ${line.substitute_name}` : ""}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>

                    {canPickLines ? (
                      <button
                        type="button"
                        onClick={() => onOpenPickException(line, idx)}
                        className="shrink-0 cursor-pointer rounded-lg border border-line bg-surface px-1.5 py-1 text-[10px] font-semibold text-muted transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                      >
                        OOS / Sub
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : column === "ready" ? (
        <div className="flex-1 space-y-2.5 px-3.5 py-3">
          {/* Packed Bag Summary */}
          <div className="rounded-xl border border-line bg-surface-muted/50 p-2.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <PackageCheck size={13.5} className="text-accent" />
                <span>
                  Packed Bag · {order.items_count ?? lines.length} units ({lines.length} lines)
                </span>
              </span>
              {oosCount > 0 ? (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                  {oosCount} OOS
                </span>
              ) : null}
            </div>
            <p className="mt-1 line-clamp-2 text-[11px] text-muted">
              {lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}
            </p>
          </div>

          {/* Assigned Driver Pill */}
          {order.delivery_staff_name ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2 dark:border-violet-500/30 dark:bg-violet-500/15">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink">
                  <Bike size={13.5} />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-violet-900 dark:text-violet-200">
                    {order.delivery_staff_name}
                  </p>
                  <p className="text-[10.5px] text-violet-700 dark:text-violet-300">
                    {order.delivery_staff_phone || "Assigned driver"}
                  </p>
                </div>
              </div>
              <CheckCircle2 size={15} className="shrink-0 text-accent" />
            </div>
          ) : null}

          {/* Quick Print Split Bar */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => onPrint("store_copy")}
              className="inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-lg border border-line bg-surface px-1.5 text-[10.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-surface-muted"
            >
              <Printer size={11} />
              <span className="truncate">Pack Slip</span>
            </button>
            <button
              type="button"
              onClick={() => onPrint("customer_receipt")}
              className="inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-lg border border-line bg-surface px-1.5 text-[10.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-surface-muted"
            >
              <Receipt size={11} />
              <span className="truncate">Invoice</span>
            </button>
            <button
              type="button"
              onClick={() => onPrint("a4_pdf")}
              className="inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-lg border border-line bg-surface px-1.5 text-[10.5px] font-semibold text-ink transition hover:border-accent/50 hover:bg-surface-muted"
            >
              <FileText size={11} />
              <span className="truncate">A4 PDF</span>
            </button>
          </div>
        </div>
      ) : (
        /* Column 1 — Incoming Item List */
        <div className="flex-1 px-3.5 py-2.5">
          <ul className="space-y-1.5">
            {lines.map((line, idx) => (
              <li key={line.id || `${idx}-${line.name}`} className="flex items-start justify-between gap-2 text-[12.5px]">
                <div className="flex min-w-0 items-start gap-1.5">
                  <span className="mt-0.5 shrink-0 rounded bg-surface-muted px-1.5 py-0.2 font-mono text-[11px] font-bold text-ink tabular-nums">
                    {line.qty}×
                  </span>
                  <div className="min-w-0">
                    <span className="block text-[12.5px] font-semibold leading-snug text-ink">{line.name}</span>
                    {showLineDepartments && line.counter_name ? (
                      <span className="mt-0.5 inline-block rounded bg-surface-muted px-1.5 py-0.2 text-[9.5px] font-semibold text-muted">
                        {line.counter_name}
                      </span>
                    ) : null}
                  </div>
                </div>
                {line.total_paise != null ? (
                  <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                    {formatInr(line.total_paise)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Action Footer */}
      <div className="space-y-2 border-t border-line bg-surface-muted/30 p-3">
        {column === "incoming" && status === "placed" ? (
          <>
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onAcceptAndPack}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <RefreshCw size={13.5} className="animate-spin" /> : null}
              <span>Accept &amp; Pack</span>
              <ArrowRight size={14} />
            </button>
            <div className={`grid gap-1.5 ${!isKiosk ? "grid-cols-3" : "grid-cols-2"}`}>
              <button
                type="button"
                disabled={busy || !canManageOrders}
                onClick={onAcceptOnly}
                className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-surface text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Check size={12.5} />
                <span>Accept</span>
              </button>
              {!isKiosk ? (
                <button
                  type="button"
                  disabled={busy || !canManageOrders}
                  onClick={onReassignLocation}
                  title="Reassign to another Store or Warehouse"
                  className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-xl border border-accent/30 bg-accent-soft text-[11.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowLeftRight size={11.5} />
                  <span>Reassign</span>
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy || !canManageOrders}
                onClick={onReject}
                className="flex h-8 cursor-pointer items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 text-[11.5px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
              >
                <X size={12.5} />
                <span>Reject</span>
              </button>
            </div>
          </>
        ) : column === "incoming" && status === "accepted" ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onStartPacking}
              className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <RefreshCw size={13.5} className="animate-spin" /> : null}
              <span>Start Packing</span>
              <ArrowRight size={14} />
            </button>
            {!isKiosk ? (
              <button
                type="button"
                disabled={busy || !canManageOrders}
                onClick={onReassignLocation}
                title="Reassign to another Store or Warehouse"
                className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-accent/30 bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowLeftRight size={12.5} />
                <span>Reassign</span>
              </button>
            ) : null}
          </div>
        ) : column === "packing" ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy || !canManageOrders}
                onClick={onRevertToAccepted}
                className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowLeft size={12.5} />
                <span>Back</span>
              </button>
              <button
                type="button"
                disabled={busy || !canManageOrders}
                onClick={onMarkReady}
                className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? <RefreshCw size={13.5} className="animate-spin" /> : null}
                <span>{order.fulfillment === "pickup" ? "Mark Ready for Pickup" : "Mark Ready for Dispatch"}</span>
                <ArrowRight size={14} />
              </button>
            </div>
            {!isKiosk && canManageOrders ? (
              <button
                type="button"
                disabled={busy}
                onClick={onReassignLocation}
                title="Reassign to another Store or Warehouse"
                className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft text-[11.5px] font-semibold text-accent transition hover:bg-accent hover:text-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowLeftRight size={12} />
                <span>Reassign Location</span>
              </button>
            ) : null}
          </div>
        ) : column === "ready" && status === "ready" ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onRevertToPacking}
              className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowLeft size={12.5} />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={busy || !canDispatch}
              onClick={onAssignDriver}
              className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent-btn px-3 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Bike size={14} />
              <span>Assign Driver</span>
            </button>
          </div>
        ) : column === "ready" && status === "partner_assigned" ? (
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onHandOverToDriver}
              className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent-btn px-3 text-[12.5px] font-semibold text-accent-ink shadow-2xs transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <RefreshCw size={13.5} className="animate-spin" /> : null}
              <span>Hand Over to Driver</span>
              <ArrowRight size={14} />
            </button>
            <button
              type="button"
              disabled={busy || !canDispatch}
              onClick={onAssignDriver}
              className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-line bg-surface text-[11.5px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Bike size={12} />
              <span>Change Driver</span>
            </button>
          </div>
        ) : column === "ready" && status === "ready_for_pickup" ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onRevertToPacking}
              className="flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowLeft size={12.5} />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={busy || !canManageOrders}
              onClick={onMarkPickedUp}
              className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-[12.5px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <RefreshCw size={13.5} className="animate-spin" /> : <Check size={14} />}
              <span>Mark Picked Up</span>
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

// ============================================================================
// Subcomponent: Print Split Popover
// ============================================================================

function PrintSplitPopover({
  alignRight = false,
  hasSaleId,
  onSelect,
}: {
  alignRight?: boolean;
  hasSaleId: boolean;
  onSelect: (mode: "store_copy" | "customer_receipt" | "a4_pdf") => void;
}) {
  return (
    <div
      className={`absolute ${alignRight ? "right-0" : "left-0"} top-full z-30 mt-1.5 w-48 rounded-xl border border-line bg-surface p-1 shadow-xl`}
    >
      <button
        type="button"
        onClick={() => onSelect("store_copy")}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-muted"
      >
        <Printer size={13} className="text-accent" />
        <span>Packing Slip</span>
      </button>
      <button
        type="button"
        onClick={() => onSelect("customer_receipt")}
        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-muted"
      >
        <Receipt size={13} className="text-sky-600 dark:text-sky-400" />
        <span>Customer Invoice</span>
      </button>
      <button
        type="button"
        onClick={() => onSelect("a4_pdf")}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink transition hover:bg-surface-muted"
      >
        <span className="flex items-center gap-2">
          <FileText size={13} className="text-emerald-600 dark:text-emerald-400" />
          <span>A4 Tax Invoice PDF</span>
        </span>
        {!hasSaleId ? <span className="text-[9.5px] text-muted">Pending</span> : null}
      </button>
    </div>
  );
}

// ============================================================================
// Subcomponent: Active SLA Timer (Ticks ONLY on active stages!)
// ============================================================================

function ActiveSlaTimer({ timestamp }: { timestamp: string }) {
  const [elapsedMins, setElapsedMins] = useState<number>(0);
  const [formatted, setFormatted] = useState<string>("00:00");

  useEffect(() => {
    const compute = () => {
      const created = new Date(timestamp).getTime();
      if (Number.isNaN(created)) {
        setElapsedMins(0);
        setFormatted("00:00");
        return;
      }
      const diffSec = Math.max(0, Math.floor((Date.now() - created) / 1000));
      const mins = Math.floor(diffSec / 60);
      const secs = diffSec % 60;
      setElapsedMins(mins);

      if (mins >= 1440) {
        const days = Math.floor(mins / 1440);
        const remHrs = Math.floor((mins % 1440) / 60);
        setFormatted(`${days}d ${remHrs}h`);
      } else if (mins >= 60) {
        const hrs = Math.floor(mins / 60);
        const remMins = mins % 60;
        setFormatted(`${hrs}h ${remMins}m`);
      } else {
        setFormatted(`${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`);
      }
    };

    compute();
    const timer = window.setInterval(compute, 1000);
    return () => window.clearInterval(timer);
  }, [timestamp]);

  const toneClass =
    elapsedMins >= 20
      ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300"
      : elapsedMins >= 10
        ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-300"
        : "border-line bg-surface text-muted";

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${toneClass}`}
    >
      <Clock size={10.5} />
      <span>{formatted}</span>
    </span>
  );
}

// ============================================================================
// Subcomponent: Clean Retail Empty Column State
// ============================================================================

function EmptyColumn({
  icon: Icon,
  title,
  description,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-5 py-14 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl border border-line bg-surface text-muted shadow-2xs">
        <Icon size={20} />
      </div>
      <p className="mt-3 text-[13.5px] font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-[220px] text-[11.5px] leading-relaxed text-muted">{description}</p>
    </div>
  );
}

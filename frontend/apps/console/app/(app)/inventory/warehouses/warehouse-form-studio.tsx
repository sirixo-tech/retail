"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Compass,
  Copy,
  Crosshair,
  Info,
  Layers,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Store,
  Warehouse,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  SettingsToggleRow,
  StickySettingsSaveBar,
  TimePicker,
  notify,
} from "@selfx/ui";
import { PinMap } from "@/components/pin-map";
import { INDIAN_GST_STATES, normalizeGstStateCode } from "@/app/lib/indian-gst-states";

export type WarehouseType = "warehouse" | "in_store_hub";

type LinkedStoreRef = {
  id: string;
  name: string;
  code?: string;
  priority?: number;
};

type StoreRecord = {
  id: string;
  name: string;
  code: string;
  location_role?: "store" | "dark_store" | "warehouse" | null;
  warehouse_type?: WarehouseType | null;
  address_line?: string | null;
  city?: string | null;
  state_code?: string | null;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
  opening_time?: string | null;
  closing_time?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  delivery_radius_km?: number | null;
  service_radius_km?: number | null;
  serviceable_pincodes?: string[] | string | null;
  max_concurrent_orders?: number | null;
  online_routing_priority?: number | null;
  accepts_online_orders?: boolean | null;
  auto_approve_transfers?: boolean | null;
  service_area_notes?: string | null;
  capacity?: string | null;
  format?: string | null;
  manager?: string | null;
  legal_entity_id?: string | null;
  linked_store_id?: string | null;
  linked_store_ids?: string[];
  linked_stores?: LinkedStoreRef[];
  departments_count?: number;
  settings?: {
    opening_time?: string | null;
    closing_time?: string | null;
    delivery_radius_km?: number | null;
    serviceable_pincodes?: string[] | string | null;
    warehouse?: {
      open_time?: string | null;
      close_time?: string | null;
      delivery_radius_km?: number | null;
      serviceable_pincodes?: string[] | string | null;
    } | null;
    [key: string]: unknown;
  } | null;
};

type LegalEntityOption = {
  id: string;
  name: string;
  state?: string | null;
};

const STARTER_DEPT_PRESETS = [
  "Main Dispatch",
  "Cold Storage",
  "Fresh Produce",
  "Dry Grocery",
  "Electronics",
] as const;

const SHIFT_PRESETS = [
  { label: "07:00 – 22:00 · Standard", open: "07:00", close: "22:00" },
  { label: "09:00 – 21:00 · Daytime", open: "09:00", close: "21:00" },
  { label: "24 Hours", open: "00:00", close: "23:59" },
] as const;

const DEFAULT_LAT = 12.9716;
const DEFAULT_LNG = 77.5946;

function formatShiftDuration(open: string, close: string): string {
  if (!open || !close) return "—";
  if (open === "00:00" && close === "23:59") return "24h";
  const [oh, om] = open.split(":").map(Number);
  const [ch, cm] = close.split(":").map(Number);
  if (![oh, om, ch, cm].every((n) => Number.isFinite(n))) return "—";
  let mins = ch * 60 + cm - (oh * 60 + om);
  if (mins <= 0) mins += 24 * 60;
  const hrs = mins / 60;
  return Number.isInteger(hrs) ? `${hrs}h` : `${hrs.toFixed(1)}h`;
}

function scrollToSection(sectionId: string): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById(sectionId);
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function csrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function generateCodeFromName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return cleaned.slice(0, 6);
}

function parsePincodesList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );
}

function extractPincodesArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((item) => String(item).trim())
          .filter(Boolean),
      ),
    );
  }
  if (typeof raw === "string") {
    return parsePincodesList(raw);
  }
  return [];
}

function extractApiError(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const obj = body as {
    error?: { message?: string };
    message?: string;
    errors?: Record<string, string[] | string>;
  };
  if (obj.error?.message) return obj.error.message;
  if (obj.errors && typeof obj.errors === "object") {
    for (const val of Object.values(obj.errors)) {
      if (Array.isArray(val) && val[0]) return String(val[0]);
      if (typeof val === "string" && val) return val;
    }
  }
  if (obj.message) return obj.message;
  return fallback;
}

function isWarehouseRecord(store: StoreRecord): boolean {
  return store.location_role === "warehouse" || store.location_role === "dark_store";
}

function resolveLinkedIds(wh: StoreRecord): string[] {
  if (Array.isArray(wh.linked_store_ids) && wh.linked_store_ids.length > 0) {
    return wh.linked_store_ids;
  }
  if (Array.isArray(wh.linked_stores) && wh.linked_stores.length > 0) {
    return wh.linked_stores.map((s) => s.id);
  }
  if (wh.linked_store_id) {
    return [wh.linked_store_id];
  }
  return [];
}

function stateLabelForCode(code: string): string {
  const normalized = normalizeGstStateCode(code);
  const found = INDIAN_GST_STATES.find((st) => st.code === normalized);
  return found ? found.name : code;
}

export interface WarehouseFormStudioProps {
  mode: "create" | "edit";
  warehouseId?: string;
  initialType?: WarehouseType;
}

export function WarehouseFormStudio({
  mode,
  warehouseId,
  initialType = "warehouse",
}: WarehouseFormStudioProps) {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [retailStores, setRetailStores] = useState<StoreRecord[]>([]);
  const [legalEntities, setLegalEntities] = useState<LegalEntityOption[]>([]);
  const [existingWh, setExistingWh] = useState<StoreRecord | null>(null);

  // Form state — 100% parity with backend StoreController store() & update()
  const [whType, setWhType] = useState<WarehouseType>(initialType);
  const [whName, setWhName] = useState("");
  const [whCode, setWhCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(mode === "edit");
  const [whManager, setWhManager] = useState("");
  const [whLegalEntityId, setWhLegalEntityId] = useState("");
  const [whFormat, setWhFormat] = useState(
    initialType === "in_store_hub"
      ? "In-Store Backroom & Fulfillment Hub"
      : "Central Distribution & Fulfillment Warehouse",
  );
  const [whCapacity, setWhCapacity] = useState("");
  const [whLinkedStoreIds, setWhLinkedStoreIds] = useState<string[]>([]);

  // Location & Delivery Coverage
  const [whAddress, setWhAddress] = useState("");
  const [whCity, setWhCity] = useState(process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "");
  const [whState, setWhState] = useState("29");
  const [whPincode, setWhPincode] = useState("");
  const [whLat, setWhLat] = useState<number>(DEFAULT_LAT);
  const [whLng, setWhLng] = useState<number>(DEFAULT_LNG);
  const [locatingGps, setLocatingGps] = useState(false);

  // Delivery coverage (shown when Accepts Online Orders is ON)
  const [whRadiusKm, setWhRadiusKm] = useState("10");
  const [whPincodes, setWhPincodes] = useState<string[]>([]);
  const [pincodeDraft, setPincodeDraft] = useState("");
  const [whNotes, setWhNotes] = useState("");

  // Operating Hours & Fulfillment Controls
  const [whOpenTime, setWhOpenTime] = useState("07:00");
  const [whCloseTime, setWhCloseTime] = useState("22:00");
  const [whAcceptsOnline, setWhAcceptsOnline] = useState(false);
  const [whAutoApproveTransfers, setWhAutoApproveTransfers] = useState(false);
  const [whMaxConcurrentOrders, setWhMaxConcurrentOrders] = useState("");
  const [whRoutingPriority, setWhRoutingPriority] = useState("100");

  // Create-mode provisioning
  const [whStarterDepts, setWhStarterDepts] = useState<string[]>([
    "Main Dispatch",
    "Cold Storage",
    "Fresh Produce",
  ]);
  const [whCloneCatalog, setWhCloneCatalog] = useState(true);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const initialSnapshotRef = useRef<string>("");

  const buildSnapshot = useCallback(
    (override?: Partial<{
      whType: WarehouseType;
      whName: string;
      whCode: string;
      whManager: string;
      whLegalEntityId: string;
      whFormat: string;
      whCapacity: string;
      whLinkedStoreIds: string[];
      whAddress: string;
      whCity: string;
      whState: string;
      whPincode: string;
      whLat: number;
      whLng: number;
      whRadiusKm: string;
      whPincodes: string[];
      whNotes: string;
      whOpenTime: string;
      whCloseTime: string;
      whAcceptsOnline: boolean;
      whAutoApproveTransfers: boolean;
      whMaxConcurrentOrders: string;
      whRoutingPriority: string;
      whStarterDepts: string[];
      whCloneCatalog: boolean;
    }>) =>
      JSON.stringify({
        whType: override?.whType ?? whType,
        whName: override?.whName ?? whName,
        whCode: override?.whCode ?? whCode,
        whManager: override?.whManager ?? whManager,
        whLegalEntityId: override?.whLegalEntityId ?? whLegalEntityId,
        whFormat: override?.whFormat ?? whFormat,
        whCapacity: override?.whCapacity ?? whCapacity,
        whLinkedStoreIds: override?.whLinkedStoreIds ?? whLinkedStoreIds,
        whAddress: override?.whAddress ?? whAddress,
        whCity: override?.whCity ?? whCity,
        whState: override?.whState ?? whState,
        whPincode: override?.whPincode ?? whPincode,
        whLat: override?.whLat ?? whLat,
        whLng: override?.whLng ?? whLng,
        whRadiusKm: override?.whRadiusKm ?? whRadiusKm,
        whPincodes: override?.whPincodes ?? whPincodes,
        whNotes: override?.whNotes ?? whNotes,
        whOpenTime: override?.whOpenTime ?? whOpenTime,
        whCloseTime: override?.whCloseTime ?? whCloseTime,
        whAcceptsOnline: override?.whAcceptsOnline ?? whAcceptsOnline,
        whAutoApproveTransfers: override?.whAutoApproveTransfers ?? whAutoApproveTransfers,
        whMaxConcurrentOrders: override?.whMaxConcurrentOrders ?? whMaxConcurrentOrders,
        whRoutingPriority: override?.whRoutingPriority ?? whRoutingPriority,
        whStarterDepts: override?.whStarterDepts ?? whStarterDepts,
        whCloneCatalog: override?.whCloneCatalog ?? whCloneCatalog,
      }),
    [
      whType,
      whName,
      whCode,
      whManager,
      whLegalEntityId,
      whFormat,
      whCapacity,
      whLinkedStoreIds,
      whAddress,
      whCity,
      whState,
      whPincode,
      whLat,
      whLng,
      whRadiusKm,
      whPincodes,
      whNotes,
      whOpenTime,
      whCloseTime,
      whAcceptsOnline,
      whAutoApproveTransfers,
      whMaxConcurrentOrders,
      whRoutingPriority,
      whStarterDepts,
      whCloneCatalog,
    ],
  );

  const hydrateFromExisting = useCallback((wh: StoreRecord) => {
    const resolvedType: WarehouseType = wh.warehouse_type === "in_store_hub" ? "in_store_hub" : "warehouse";
    const linkedIds = resolveLinkedIds(wh);
    const trimmedLinked = resolvedType === "in_store_hub" ? linkedIds.slice(0, 1) : linkedIds;
    const resolvedOpen =
      wh.open_time ||
      wh.opening_time ||
      wh.settings?.warehouse?.open_time ||
      wh.settings?.opening_time ||
      "07:00";
    const resolvedClose =
      wh.close_time ||
      wh.closing_time ||
      wh.settings?.warehouse?.close_time ||
      wh.settings?.closing_time ||
      "22:00";
    const resolvedRadiusRaw =
      wh.service_radius_km ??
      wh.delivery_radius_km ??
      wh.settings?.warehouse?.delivery_radius_km ??
      wh.settings?.delivery_radius_km;
    const resolvedRadius =
      resolvedRadiusRaw != null && Number.isFinite(Number(resolvedRadiusRaw)) && Number(resolvedRadiusRaw) > 0
        ? String(resolvedRadiusRaw)
        : "";
    const resolvedPins = extractPincodesArray(
      wh.serviceable_pincodes ??
        wh.settings?.warehouse?.serviceable_pincodes ??
        wh.settings?.serviceable_pincodes,
    );
    const resolvedState = normalizeGstStateCode(wh.state_code) || "29";
    const resolvedLat = typeof wh.lat === "number" && Number.isFinite(wh.lat) ? wh.lat : DEFAULT_LAT;
    const resolvedLng = typeof wh.lng === "number" && Number.isFinite(wh.lng) ? wh.lng : DEFAULT_LNG;
    const resolvedMaxConcurrent =
      wh.max_concurrent_orders != null && Number.isFinite(Number(wh.max_concurrent_orders))
        ? String(wh.max_concurrent_orders)
        : "";
    const resolvedPriority =
      wh.online_routing_priority != null && Number.isFinite(Number(wh.online_routing_priority))
        ? String(wh.online_routing_priority)
        : "100";
    const resolvedFormat = wh.format || "Central Distribution & Fulfillment Warehouse";

    setExistingWh(wh);
    setWhType(resolvedType);
    setWhName(wh.name || "");
    setWhCode(wh.code || "");
    setCodeTouched(true);
    setWhManager(wh.manager || "");
    setWhLegalEntityId(wh.legal_entity_id || "");
    setWhFormat(resolvedFormat);
    setWhCapacity(wh.capacity || "");
    setWhLinkedStoreIds(trimmedLinked);
    setWhAddress(wh.address_line || "");
    setWhCity(wh.city || "");
    setWhState(resolvedState);
    setWhPincode(wh.pincode || "");
    setWhLat(resolvedLat);
    setWhLng(resolvedLng);
    setWhRadiusKm(resolvedRadius);
    setWhPincodes(resolvedPins);
    setPincodeDraft("");
    setWhNotes(wh.service_area_notes || "");
    setWhOpenTime(resolvedOpen);
    setWhCloseTime(resolvedClose);
    setWhAcceptsOnline(Boolean(wh.accepts_online_orders));
    setWhAutoApproveTransfers(Boolean(wh.auto_approve_transfers));
    setWhMaxConcurrentOrders(resolvedMaxConcurrent);
    setWhRoutingPriority(resolvedPriority);
    setWhCloneCatalog(false);

    initialSnapshotRef.current = JSON.stringify({
      whType: resolvedType,
      whName: wh.name || "",
      whCode: wh.code || "",
      whManager: wh.manager || "",
      whLegalEntityId: wh.legal_entity_id || "",
      whFormat: resolvedFormat,
      whCapacity: wh.capacity || "",
      whLinkedStoreIds: trimmedLinked,
      whAddress: wh.address_line || "",
      whCity: wh.city || "",
      whState: resolvedState,
      whPincode: wh.pincode || "",
      whLat: resolvedLat,
      whLng: resolvedLng,
      whRadiusKm: resolvedRadius,
      whPincodes: resolvedPins,
      whNotes: wh.service_area_notes || "",
      whOpenTime: resolvedOpen,
      whCloseTime: resolvedClose,
      whAcceptsOnline: Boolean(wh.accepts_online_orders),
      whAutoApproveTransfers: Boolean(wh.auto_approve_transfers),
      whMaxConcurrentOrders: resolvedMaxConcurrent,
      whRoutingPriority: resolvedPriority,
      whStarterDepts: ["Main Dispatch", "Cold Storage", "Fresh Produce"],
      whCloneCatalog: false,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setLoading(true);
      setLoadError(null);
      setNotFound(false);
      try {
        const [storesRes, leRes] = await Promise.all([
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/legal-entities", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);
        if (cancelled) return;

        let allStores: StoreRecord[] = [];
        if (storesRes.ok) {
          const body = await storesRes.json();
          allStores = (body?.data?.stores ?? []) as StoreRecord[];
        } else {
          setLoadError("Could not load store directory. Please refresh and try again.");
        }

        if (leRes.ok) {
          const leBody = await leRes.json();
          setLegalEntities(Array.isArray(leBody?.data) ? leBody.data : []);
        }

        const retail = allStores.filter((s) => !isWarehouseRecord(s));
        setRetailStores(retail);

        if (mode === "edit") {
          const target = allStores.find((s) => s.id === warehouseId && isWarehouseRecord(s));
          if (!target) {
            setNotFound(true);
            return;
          }
          hydrateFromExisting(target);
        } else {
          const firstRetail = retail[0] ?? null;
          const fallbackCity = process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "";
          const nextLinked = initialType === "in_store_hub" && firstRetail ? [firstRetail.id] : [];
          const nextName = initialType === "in_store_hub" && firstRetail ? `${firstRetail.name} Backroom` : "";
          const nextCode = nextName ? generateCodeFromName(nextName) : "";
          const nextFormat =
            initialType === "in_store_hub"
              ? "In-Store Backroom & Fulfillment Hub"
              : "Central Distribution & Fulfillment Warehouse";
          const nextAddr = initialType === "in_store_hub" ? (firstRetail?.address_line || "") : "";
          const nextCity = initialType === "in_store_hub" ? (firstRetail?.city || fallbackCity) : fallbackCity;
          const nextState =
            initialType === "in_store_hub"
              ? normalizeGstStateCode(firstRetail?.state_code) || "29"
              : normalizeGstStateCode(firstRetail?.state_code) || "29";
          const nextPincode = initialType === "in_store_hub" ? (firstRetail?.pincode || "") : "";
          const nextLat =
            initialType === "in_store_hub" && typeof firstRetail?.lat === "number" && Number.isFinite(firstRetail.lat)
              ? firstRetail.lat
              : DEFAULT_LAT;
          const nextLng =
            initialType === "in_store_hub" && typeof firstRetail?.lng === "number" && Number.isFinite(firstRetail.lng)
              ? firstRetail.lng
              : DEFAULT_LNG;

          setWhType(initialType);
          setWhLinkedStoreIds(nextLinked);
          setWhName(nextName);
          setWhCode(nextCode);
          setCodeTouched(false);
          setWhFormat(nextFormat);
          setWhAddress(nextAddr);
          setWhCity(nextCity);
          setWhState(nextState);
          setWhPincode(nextPincode);
          setWhLat(nextLat);
          setWhLng(nextLng);

          initialSnapshotRef.current = JSON.stringify({
            whType: initialType,
            whName: nextName,
            whCode: nextCode,
            whManager: "",
            whLegalEntityId: "",
            whFormat: nextFormat,
            whCapacity: "",
            whLinkedStoreIds: nextLinked,
            whAddress: nextAddr,
            whCity: nextCity,
            whState: nextState,
            whPincode: nextPincode,
            whLat: nextLat,
            whLng: nextLng,
            whRadiusKm: "10",
            whPincodes: [],
            whNotes: "",
            whOpenTime: "07:00",
            whCloseTime: "22:00",
            whAcceptsOnline: false,
            whAutoApproveTransfers: false,
            whMaxConcurrentOrders: "",
            whRoutingPriority: "100",
            whStarterDepts: ["Main Dispatch", "Cold Storage", "Fresh Produce"],
            whCloneCatalog: true,
          });
        }
      } catch {
        if (!cancelled) {
          setLoadError("Network error while loading warehouse studio.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [mode, warehouseId, initialType, hydrateFromExisting]);

  const currentSnapshot = buildSnapshot();
  const isDirty = useMemo(() => {
    if (loading || !initialSnapshotRef.current) return false;
    return currentSnapshot !== initialSnapshotRef.current || pincodeDraft.trim().length > 0;
  }, [loading, currentSnapshot, pincodeDraft]);

  const linkedStoresSelected = useMemo(
    () =>
      whLinkedStoreIds
        .map((id) => retailStores.find((s) => s.id === id))
        .filter((s): s is StoreRecord => Boolean(s)),
    [whLinkedStoreIds, retailStores],
  );

  const primaryLinkedStore = linkedStoresSelected[0] ?? null;

  function handleNameChange(value: string) {
    setWhName(value);
    if (mode === "create" && !codeTouched) {
      setWhCode(generateCodeFromName(value));
    }
  }

  function handleTypeSwitch(nextType: WarehouseType) {
    setWhType(nextType);
    if (nextType === "in_store_hub") {
      setWhLinkedStoreIds((prev) => {
        if (prev.length > 0) return prev.slice(0, 1);
        return retailStores[0]?.id ? [retailStores[0].id] : [];
      });
      if (mode === "create" && whFormat === "Central Distribution & Fulfillment Warehouse") {
        setWhFormat("In-Store Backroom & Fulfillment Hub");
      }
    } else if (mode === "create" && whFormat === "In-Store Backroom & Fulfillment Hub") {
      setWhFormat("Central Distribution & Fulfillment Warehouse");
    }
  }

  function copyFromLinkedStore(store: StoreRecord) {
    if (store.address_line) setWhAddress(store.address_line);
    if (store.city) setWhCity(store.city);
    if (store.state_code) {
      const normalized = normalizeGstStateCode(store.state_code);
      if (normalized) setWhState(normalized);
    }
    if (store.pincode) setWhPincode(store.pincode);
    if (typeof store.lat === "number" && Number.isFinite(store.lat)) setWhLat(store.lat);
    if (typeof store.lng === "number" && Number.isFinite(store.lng)) setWhLng(store.lng);
    notify.success(`Copied address & GPS pin from ${store.name}.`);
  }

  function handleUseCurrentLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      notify.error("Browser geolocation is unavailable on this device.");
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        setWhLat(nextLat);
        setWhLng(nextLng);
        try {
          const rev = await fetch(
            `/api/v1/public/maps/reverse-geocode?lat=${encodeURIComponent(nextLat)}&lng=${encodeURIComponent(nextLng)}`,
            { headers: { Accept: "application/json" } },
          );
          if (rev.ok) {
            const json = (await rev.json().catch(() => null)) as {
              data?: {
                provider?: string;
                formatted_address?: string | null;
                city?: string | null;
                pincode?: string | null;
              };
            } | null;
            const d = json?.data;
            if (d && d.provider === "google") {
              if (d.formatted_address) setWhAddress((prev) => prev || d.formatted_address || "");
              if (d.city) setWhCity((prev) => prev || d.city || "");
              if (d.pincode) {
                const digits = String(d.pincode).replace(/\D/g, "").slice(0, 6);
                if (digits) setWhPincode((prev) => prev || digits);
              }
            }
          }
        } catch {
          // Keep GPS coordinates even if reverse-geocode is unavailable
        } finally {
          setLocatingGps(false);
        }
        notify.success("Updated GPS coordinates from your current location.");
      },
      () => {
        setLocatingGps(false);
        notify.error("Could not access current location. Please allow location permission or click on the map.");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  function commitPincodeDraft(raw: string) {
    const incoming = parsePincodesList(raw);
    if (incoming.length === 0) {
      setPincodeDraft("");
      return;
    }
    setWhPincodes((prev) => Array.from(new Set([...prev, ...incoming])));
    setPincodeDraft("");
  }

  function handlePincodeKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === "," || e.key === ";" || e.key === " ") {
      if (pincodeDraft.trim()) {
        e.preventDefault();
        commitPincodeDraft(pincodeDraft);
      } else if (e.key === "Enter") {
        e.preventDefault();
      }
    } else if (e.key === "Backspace" && !pincodeDraft && whPincodes.length > 0) {
      setWhPincodes((prev) => prev.slice(0, -1));
    }
  }

  function toggleStarterDepartment(preset: string) {
    setWhStarterDepts((prev) =>
      prev.includes(preset)
        ? prev.length > 1
          ? prev.filter((item) => item !== preset)
          : prev
        : [...prev, preset],
    );
  }

  function handleDiscard() {
    if (mode === "edit" && existingWh) {
      hydrateFromExisting(existingWh);
      setFormError(null);
      notify.info("Reverted unsaved changes.");
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!whName.trim()) {
      setFormError("Warehouse name is required.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    const mergedPincodes = Array.from(
      new Set([...whPincodes, ...parsePincodesList(pincodeDraft)]),
    );
    if (pincodeDraft.trim()) {
      setWhPincodes(mergedPincodes);
      setPincodeDraft("");
    }

    setSaving(true);
    setFormError(null);
    try {
      if (!csrf()) {
        await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      }

      const parsedRadius =
        whRadiusKm.trim() !== "" && Number.isFinite(Number(whRadiusKm)) && Number(whRadiusKm) > 0
          ? Number(whRadiusKm)
          : null;
      const parsedMaxConcurrent =
        whMaxConcurrentOrders.trim() !== "" &&
        Number.isFinite(Number(whMaxConcurrentOrders)) &&
        Number(whMaxConcurrentOrders) >= 1
          ? Math.floor(Number(whMaxConcurrentOrders))
          : null;
      const parsedPriority =
        whRoutingPriority.trim() !== "" && Number.isFinite(Number(whRoutingPriority))
          ? Math.min(999, Math.max(1, Math.floor(Number(whRoutingPriority))))
          : 100;
      const cleanOpen = whOpenTime || "07:00";
      const cleanClose = whCloseTime || "22:00";
      const cleanStateCode = normalizeGstStateCode(whState) || whState.trim() || "29";

      const payload = {
        name: whName.trim(),
        code: whCode.trim() ? whCode.trim().toUpperCase() : undefined,
        location_role: "warehouse" as const,
        warehouse_type: whType,
        linked_store_ids: whType === "in_store_hub" ? whLinkedStoreIds.slice(0, 1) : whLinkedStoreIds,
        accepts_online_orders: whAcceptsOnline,
        auto_approve_transfers: whAutoApproveTransfers,
        format: whFormat.trim() || null,
        capacity: whCapacity.trim() || null,
        manager: whManager.trim() || null,
        address_line: whAddress.trim() || null,
        city: whCity.trim() || null,
        state_code: cleanStateCode,
        pincode: whPincode.trim() || null,
        lat: Number.isFinite(whLat) ? whLat : null,
        lng: Number.isFinite(whLng) ? whLng : null,
        opening_time: cleanOpen,
        closing_time: cleanClose,
        open_time: cleanOpen,
        close_time: cleanClose,
        service_radius_km: parsedRadius,
        delivery_radius_km: parsedRadius,
        serviceable_pincodes: mergedPincodes,
        max_concurrent_orders: parsedMaxConcurrent,
        online_routing_priority: parsedPriority,
        service_area_notes: whNotes.trim() || null,
        legal_entity_id: whLegalEntityId || null,
        settings: {
          ...(existingWh?.settings ?? {}),
          opening_time: cleanOpen,
          closing_time: cleanClose,
          delivery_radius_km: parsedRadius,
          serviceable_pincodes: mergedPincodes,
          warehouse: {
            ...(existingWh?.settings?.warehouse ?? {}),
            open_time: cleanOpen,
            close_time: cleanClose,
            delivery_radius_km: parsedRadius,
            serviceable_pincodes: mergedPincodes,
          },
        },
        ...(mode === "create"
          ? {
              clone_catalog: whCloneCatalog,
              departments: whStarterDepts,
            }
          : {}),
      };

      const url = mode === "edit" && warehouseId ? `/api/v1/stores/${warehouseId}` : "/api/v1/stores";
      const method = mode === "edit" ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const message = extractApiError(body, "Could not save warehouse configuration.");
        setFormError(message);
        notify.error(message);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      initialSnapshotRef.current = buildSnapshot({ whPincodes: mergedPincodes });
      notify.success(
        mode === "edit"
          ? `${whName.trim()} updated.`
          : `${whName.trim()} created and ready for inventory.`,
      );
      router.push("/inventory/warehouses");
    } catch {
      const msg = "Network error while saving warehouse.";
      setFormError(msg);
      notify.error(msg);
    } finally {
      setSaving(false);
    }
  }

  // Readiness & progress step metrics
  const hasIdentity = whName.trim().length > 0;
  const hasNameAndCode = whName.trim().length > 0 && whCode.trim().length > 0;
  const hasLinkedStore = whLinkedStoreIds.length > 0;
  const hasLocationOrGps =
    Boolean(whCity.trim() || whAddress.trim() || whPincode.trim()) ||
    (Number.isFinite(whLat) && Number.isFinite(whLng));
  const hasHours = Boolean(whOpenTime && whCloseTime);

  const readinessItems = [
    {
      label: "Identity & Code",
      ready: hasIdentity,
      sectionId: "wh-step-identity",
      detail: hasIdentity
        ? `${whName.trim()}${whCode.trim() ? ` · ${whCode.trim().toUpperCase()}` : ""}`
        : "Enter warehouse name",
    },
    {
      label: "Linked Store",
      ready: hasLinkedStore,
      sectionId: "wh-step-identity",
      detail: hasLinkedStore
        ? linkedStoresSelected.length === 1
          ? linkedStoresSelected[0].name
          : `${linkedStoresSelected.length} stores linked`
        : whType === "in_store_hub"
          ? "Select parent retail store"
          : "Optional for standalone hub",
    },
    {
      label: "Location / GPS",
      ready: hasLocationOrGps,
      sectionId: "wh-step-location",
      detail:
        [whCity.trim(), whPincode.trim()].filter(Boolean).join(" · ") ||
        (Number.isFinite(whLat) && Number.isFinite(whLng)
          ? `${whLat.toFixed(4)}, ${whLng.toFixed(4)}`
          : "Add city or GPS pin"),
    },
    {
      label: "Operating Hours",
      ready: hasHours,
      sectionId: "wh-step-operations",
      detail: hasHours ? `${whOpenTime} – ${whCloseTime}` : "Choose opening & closing hours",
    },
  ];
  const readyCount = readinessItems.filter((item) => item.ready).length;

  const summaryLocationText =
    [whCity.trim(), whPincode.trim()].filter(Boolean).join(" · ") ||
    whAddress.trim() ||
    (whState ? stateLabelForCode(whState) : "Not specified");
  const hasValidGps = Number.isFinite(whLat) && Number.isFinite(whLng);
  const effectiveCode = whCode.trim().toUpperCase() || generateCodeFromName(whName) || "AUTO";
  const isInStoreHubMode = whType === "in_store_hub";
  const previewLinkedSummary =
    linkedStoresSelected.length === 1
      ? `Linked to ${linkedStoresSelected[0].name}`
      : linkedStoresSelected.length > 1
        ? `${linkedStoresSelected.length} linked stores`
        : null;
  const shiftDurationLabel = formatShiftDuration(whOpenTime || "07:00", whCloseTime || "22:00");
  const previewRadiusNumber = Number(whRadiusKm);
  const hasValidPreviewRadius =
    whRadiusKm.trim() !== "" && Number.isFinite(previewRadiusNumber) && previewRadiusNumber > 0;

  const progressSteps = [
    {
      number: 1,
      id: "wh-step-identity",
      title: "Type & Identity",
      complete: hasNameAndCode,
      subtitle: hasNameAndCode
        ? `${whName.trim()} · ${effectiveCode}`
        : isInStoreHubMode
          ? "In-Store Backroom · Name & code"
          : "Standalone Hub · Name & code",
    },
    {
      number: 2,
      id: "wh-step-location",
      title: "Location & Coverage",
      complete: hasLocationOrGps,
      subtitle: summaryLocationText,
    },
    {
      number: 3,
      id: "wh-step-operations",
      title: "Hours & Fulfillment",
      complete: hasHours,
      subtitle: `${whOpenTime || "07:00"} – ${whCloseTime || "22:00"} · ${whAcceptsOnline ? "Online" : "Storage"}`,
    },
  ] as const;

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 pb-24">
        <div className="flex items-center gap-2 text-xs text-muted">
          <span>Inventory</span>
          <ChevronRight size={12} />
          <Link href="/inventory/warehouses" className="hover:text-ink">
            Warehouses
          </Link>
          <ChevronRight size={12} />
          <span className="text-ink">{mode === "edit" ? "Edit Warehouse" : "New Warehouse"}</span>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-16 text-center shadow-xs">
          <Loader2 size={22} className="mx-auto animate-spin text-accent" />
          <p className="mt-3 text-sm font-medium text-ink">
            {mode === "edit" ? "Loading warehouse details..." : "Preparing warehouse studio..."}
          </p>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-2xl py-12">
        <div className="rounded-2xl border border-line bg-surface p-8 text-center shadow-xs space-y-4">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent/12 text-accent ring-1 ring-accent/20">
            <Warehouse size={22} />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-ink">Warehouse not found</h1>
            <p className="text-sm text-muted">
              This warehouse may have been deleted or belongs to another workspace.
            </p>
          </div>
          <Link
            href="/inventory/warehouses"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink transition hover:opacity-95"
          >
            <ArrowLeft size={14} />
            Back to Warehouses
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-24">
      {/* Brand-Anchored Hero Header & Breadcrumb */}
      <div className="space-y-4">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>Inventory</span>
          <ChevronRight size={12} className="text-faint" />
          <Link href="/inventory/warehouses" className="font-medium transition hover:text-ink">
            Warehouses
          </Link>
          <ChevronRight size={12} className="text-faint" />
          <span className="font-medium text-ink">
            {mode === "edit"
              ? `Edit · ${whName.trim() || existingWh?.name || "Warehouse"}`
              : "New Warehouse"}
          </span>
        </nav>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
              {isInStoreHubMode ? (
                <Store size={22} strokeWidth={1.9} />
              ) : (
                <Warehouse size={22} strokeWidth={1.9} />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
                  {mode === "edit" ? `Edit ${existingWh?.name || "Warehouse"}` : "Create Warehouse"}
                </h1>
                {mode === "edit" && existingWh?.code ? (
                  <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-2">
                    {existingWh.code}
                  </span>
                ) : null}
                {isInStoreHubMode ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <Store size={11} />
                    In-Store Backroom
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-accent/20 bg-accent-soft/75 px-2.5 py-0.5 text-[11px] font-semibold text-accent-strong">
                    <Warehouse size={11} />
                    Standalone Hub
                  </span>
                )}
                {whAcceptsOnline ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                    <span className="size-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25" />
                    Online
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                    <span className="size-2 rounded-full bg-muted/50 ring-2 ring-muted/15" />
                    Storage
                  </span>
                )}
              </div>
              <p className="mt-1 max-w-2xl text-[13.5px] text-muted">
                {mode === "edit"
                  ? "Update location identity, store links, GPS coverage, operating hours, and fulfillment rules."
                  : "Set up a standalone distribution hub or in-store backroom with GPS coverage and dispatch controls."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/inventory/warehouses"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <ArrowLeft size={14} />
              Back to Warehouses
            </Link>
            {mode === "edit" && warehouseId ? (
              <Link
                href={`/inventory/warehouses/${warehouseId}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft/70 px-3.5 text-xs font-semibold text-accent-strong transition hover:border-accent hover:bg-accent hover:text-accent-ink"
              >
                <Boxes size={14} />
                Open Inventory
              </Link>
            ) : null}
          </div>
        </div>

        {/* Interactive 3-Step Progress Anchor Strip */}
        <nav
          aria-label="Warehouse setup sections"
          className="grid grid-cols-1 gap-2 rounded-2xl border border-line bg-surface p-2 shadow-2xs sm:grid-cols-3"
        >
          {progressSteps.map((step) => (
            <button
              key={step.id}
              type="button"
              onClick={() => scrollToSection(step.id)}
              className={`group flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                step.complete
                  ? "border-emerald-200/75 bg-emerald-50/40 hover:border-emerald-300 dark:border-emerald-500/25 dark:bg-emerald-950/20 dark:hover:border-emerald-500/40"
                  : "border-transparent bg-bg/60 hover:border-line hover:bg-bg"
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                {step.complete ? (
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300">
                    <Check size={14} strokeWidth={2.6} />
                  </span>
                ) : (
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent/12 font-mono text-xs font-semibold text-accent ring-1 ring-accent/20">
                    {step.number}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-ink">{step.title}</div>
                  <div className="truncate text-[11px] text-muted">{step.subtitle}</div>
                </div>
              </div>
              <ChevronRight
                size={14}
                className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
              />
            </button>
          ))}
        </nav>
      </div>

      {/* Error Alerts */}
      {loadError ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {formError ? (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{formError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFormError(null)}
            aria-label="Dismiss error"
            className="shrink-0 rounded-md p-0.5 hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {/* Main 2-Column Studio Grid */}
      <form
        id="warehouse-studio-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12"
      >
        {/* LEFT PRIMARY COLUMN */}
        <div className="space-y-6 xl:col-span-8">
          {/* CARD 1: WAREHOUSE TYPE & IDENTITY */}
          <section
            id="wh-step-identity"
            className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 bg-bg/55 px-6 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent ring-1 ring-accent/20">
                  {isInStoreHubMode ? (
                    <Store size={17} strokeWidth={1.85} />
                  ) : (
                    <Warehouse size={17} strokeWidth={1.85} />
                  )}
                </span>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                    Warehouse Type &amp; Identity
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Choose whether this is a standalone facility or an in-store backroom, then name and link it to retail stores.
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                Step 1 of 3
              </span>
            </div>

            <div className="space-y-5 p-6">
              {/* Elevated Warehouse Type Choice Cards */}
              <div role="radiogroup" aria-label="Warehouse type" className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <button
                  type="button"
                  role="radio"
                  aria-checked={whType === "warehouse"}
                  onClick={() => handleTypeSwitch("warehouse")}
                  className={`group relative flex cursor-pointer items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                    whType === "warehouse"
                      ? "border-accent bg-accent-soft/35 ring-1 ring-accent shadow-xs"
                      : "border-line bg-surface hover:border-accent/40 hover:bg-bg/50"
                  }`}
                >
                  <span
                    className={`flex size-10 shrink-0 items-center justify-center rounded-xl transition ${
                      whType === "warehouse"
                        ? "bg-accent text-accent-ink shadow-xs"
                        : "bg-accent/12 text-accent ring-1 ring-accent/20"
                    }`}
                  >
                    <Warehouse size={18} strokeWidth={1.85} />
                  </span>
                  <div className="min-w-0 flex-1 pr-6">
                    <div className="text-[13.5px] font-semibold text-ink">
                      Standalone / Central Warehouse
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Independent hub for bulk supplier stock, inter-branch transfers, and multi-store online dispatch.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                          whType === "warehouse"
                            ? "border-accent/20 bg-surface/90 text-accent-strong"
                            : "border-line bg-bg text-muted"
                        }`}
                      >
                        Bulk Stock
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                          whType === "warehouse"
                            ? "border-accent/20 bg-surface/90 text-accent-strong"
                            : "border-line bg-bg text-muted"
                        }`}
                      >
                        Multi-Store Dispatch
                      </span>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`absolute right-3.5 top-3.5 flex size-5 items-center justify-center rounded-full border transition ${
                      whType === "warehouse"
                        ? "border-accent bg-accent text-accent-ink shadow-2xs"
                        : "border-line bg-surface"
                    }`}
                  >
                    {whType === "warehouse" ? <Check size={12} strokeWidth={2.75} /> : null}
                  </span>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={whType === "in_store_hub"}
                  onClick={() => handleTypeSwitch("in_store_hub")}
                  className={`group relative flex cursor-pointer items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                    whType === "in_store_hub"
                      ? "border-emerald-500 bg-emerald-50/60 ring-1 ring-emerald-500 shadow-xs dark:border-emerald-500/70 dark:bg-emerald-950/30 dark:ring-emerald-500/60"
                      : "border-line bg-surface hover:border-emerald-400/50 hover:bg-bg/50"
                  }`}
                >
                  <span
                    className={`flex size-10 shrink-0 items-center justify-center rounded-xl transition ${
                      whType === "in_store_hub"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300"
                    }`}
                  >
                    <Store size={18} strokeWidth={1.85} />
                  </span>
                  <div className="min-w-0 flex-1 pr-6">
                    <div className="text-[13.5px] font-semibold text-ink">
                      In-Store Backroom Hub
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">
                      Private stockroom inside one retail store, separated from POS shelves with 1-click shelf restock.
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                          whType === "in_store_hub"
                            ? "border-emerald-200 bg-surface/90 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "border-line bg-bg text-muted"
                        }`}
                      >
                        1-Click Restock
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                          whType === "in_store_hub"
                            ? "border-emerald-200 bg-surface/90 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "border-line bg-bg text-muted"
                        }`}
                      >
                        Same Address
                      </span>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`absolute right-3.5 top-3.5 flex size-5 items-center justify-center rounded-full border transition ${
                      whType === "in_store_hub"
                        ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs"
                        : "border-line bg-surface"
                    }`}
                  >
                    {whType === "in_store_hub" ? <Check size={12} strokeWidth={2.75} /> : null}
                  </span>
                </button>
              </div>

              {/* Identity Fields */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wh-name" className="mb-1.5 block text-xs font-semibold text-ink">
                    Warehouse Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="wh-name"
                    type="text"
                    required
                    maxLength={120}
                    value={whName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder={
                      whType === "in_store_hub"
                        ? "e.g. Super-k Main Backroom"
                        : "e.g. Indiranagar Central Hub"
                    }
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor="wh-code" className="block text-xs font-semibold text-ink">
                      Warehouse Code
                    </label>
                    {mode === "create" && codeTouched ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCodeTouched(false);
                          setWhCode(generateCodeFromName(whName));
                        }}
                        className="text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                      >
                        Auto-generate
                      </button>
                    ) : null}
                  </div>
                  <input
                    id="wh-code"
                    type="text"
                    maxLength={20}
                    value={whCode}
                    onChange={(e) => {
                      setCodeTouched(true);
                      setWhCode(e.target.value.toUpperCase().replace(/\s+/g, ""));
                    }}
                    placeholder="Auto-generated (e.g. WH01)"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm uppercase text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    Short uppercase identifier used on transfer slips and stock labels.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wh-manager" className="mb-1.5 block text-xs font-semibold text-ink">
                    Manager / Operator Name
                  </label>
                  <input
                    id="wh-manager"
                    type="text"
                    maxLength={120}
                    value={whManager}
                    onChange={(e) => setWhManager(e.target.value)}
                    placeholder="e.g. Warehouse Supervisor"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                {legalEntities.length > 0 ? (
                  <div>
                    <label htmlFor="wh-legal-entity" className="mb-1.5 block text-xs font-semibold text-ink">
                      Legal Entity
                    </label>
                    <select
                      id="wh-legal-entity"
                      value={whLegalEntityId}
                      onChange={(e) => setWhLegalEntityId(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    >
                      <option value="">Default workspace entity</option>
                      {legalEntities.map((le) => (
                        <option key={le.id} value={le.id}>
                          {le.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label htmlFor="wh-capacity" className="mb-1.5 block text-xs font-semibold text-ink">
                      Storage Capacity <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <input
                      id="wh-capacity"
                      type="text"
                      maxLength={80}
                      value={whCapacity}
                      onChange={(e) => setWhCapacity(e.target.value)}
                      placeholder="e.g. 8,000 sq ft"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {legalEntities.length > 0 ? (
                  <div>
                    <label htmlFor="wh-capacity" className="mb-1.5 block text-xs font-semibold text-ink">
                      Storage Capacity <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <input
                      id="wh-capacity"
                      type="text"
                      maxLength={80}
                      value={whCapacity}
                      onChange={(e) => setWhCapacity(e.target.value)}
                      placeholder="e.g. 8,000 sq ft"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                ) : null}
                <div className={legalEntities.length === 0 ? "sm:col-span-2" : ""}>
                  <label htmlFor="wh-format" className="mb-1.5 block text-xs font-semibold text-ink">
                    Facility Format <span className="font-normal text-muted">(optional)</span>
                  </label>
                  <input
                    id="wh-format"
                    type="text"
                    maxLength={80}
                    value={whFormat}
                    onChange={(e) => setWhFormat(e.target.value)}
                    placeholder="e.g. Central Distribution & Fulfillment Warehouse"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
              </div>

              {/* Linked Retail Store(s) */}
              <div className="border-t border-line/70 pt-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-lg bg-surface-muted text-muted">
                      <Link2 size={13} />
                    </span>
                    <span className="text-xs font-semibold text-ink">
                      {whType === "in_store_hub"
                        ? "Parent Retail Store"
                        : "Linked Retail Stores"}
                    </span>
                    <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                      {whLinkedStoreIds.length > 0
                        ? `${whLinkedStoreIds.length} linked`
                        : "Optional"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {whType === "in_store_hub" && primaryLinkedStore ? (
                      <button
                        type="button"
                        onClick={() => copyFromLinkedStore(primaryLinkedStore)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft/80 px-3 text-[11.5px] font-semibold text-accent-strong transition hover:border-accent hover:bg-accent hover:text-accent-ink"
                      >
                        <Copy size={12} />
                        Copy address &amp; GPS from {primaryLinkedStore.name}
                      </button>
                    ) : null}

                    {whType === "warehouse" && retailStores.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setWhLinkedStoreIds(retailStores.map((s) => s.id))}
                        className="text-[11.5px] font-semibold text-accent hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                    ) : null}

                    {whLinkedStoreIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setWhLinkedStoreIds([])}
                        className="text-[11.5px] font-medium text-muted hover:text-ink cursor-pointer"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>

                <p className="text-xs text-muted">
                  {whType === "in_store_hub"
                    ? "Select the retail store this backroom physically serves for 1-click shelf restocking."
                    : "Link one or more retail stores for default replenishment and priority fulfillment routing. Linking does not move stock automatically."}
                </p>

                {retailStores.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-bg/40 px-4 py-3 text-xs text-muted">
                    No retail stores found yet. You can link retail branches after creating them.
                  </div>
                ) : (
                  <div
                    role={whType === "in_store_hub" ? "radiogroup" : "group"}
                    aria-label="Linked retail stores"
                    className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                  >
                    {retailStores.map((store) => {
                      const selected = whLinkedStoreIds.includes(store.id);
                      return (
                        <button
                          key={store.id}
                          type="button"
                          role={whType === "in_store_hub" ? "radio" : "checkbox"}
                          aria-checked={selected}
                          onClick={() =>
                            setWhLinkedStoreIds((prev) =>
                              whType === "in_store_hub"
                                ? [store.id]
                                : prev.includes(store.id)
                                  ? prev.filter((id) => id !== store.id)
                                  : [...prev, store.id],
                            )
                          }
                          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                            selected
                              ? isInStoreHubMode
                                ? "border-emerald-400/80 bg-emerald-50/50 text-ink shadow-2xs dark:border-emerald-500/50 dark:bg-emerald-950/25"
                                : "border-accent bg-accent-soft/35 text-ink shadow-2xs"
                              : "border-line bg-surface text-muted hover:border-accent/35 hover:bg-bg/45 hover:text-ink"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition ${
                                selected
                                  ? isInStoreHubMode
                                    ? "bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300"
                                    : "bg-accent/12 text-accent ring-1 ring-accent/20"
                                  : "bg-surface-muted text-muted"
                              }`}
                            >
                              <Store size={15} />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-ink">{store.name}</span>
                                {store.code ? (
                                  <span className="shrink-0 rounded-md border border-line/80 bg-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-2">
                                    {store.code}
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-muted">
                                {store.city || "Retail branch"}
                              </div>
                            </div>
                          </div>

                          <span
                            aria-hidden="true"
                            className={`flex size-5 shrink-0 items-center justify-center border transition ${
                              whType === "in_store_hub" ? "rounded-full" : "rounded-md"
                            } ${
                              selected
                                ? isInStoreHubMode
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : "border-accent bg-accent text-accent-ink"
                                : "border-line bg-surface"
                            }`}
                          >
                            {selected ? <Check size={11.5} strokeWidth={2.75} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* CARD 2: LOCATION & DELIVERY COVERAGE */}
          <section
            id="wh-step-location"
            className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 bg-bg/55 px-6 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/20 dark:text-sky-300">
                  <MapPin size={17} strokeWidth={1.85} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                    Location &amp; Delivery Coverage
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Enter the facility address and pin exact GPS coordinates for proximity routing and transfer logistics.
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                Step 2 of 3
              </span>
            </div>

            <div className="space-y-5 p-6">
              <div className="space-y-4">
                <div>
                  <label htmlFor="wh-address" className="mb-1.5 block text-xs font-semibold text-ink">
                    Street Address
                  </label>
                  <input
                    id="wh-address"
                    type="text"
                    maxLength={255}
                    value={whAddress}
                    onChange={(e) => setWhAddress(e.target.value)}
                    placeholder="Plot / Industrial Road / Building / Main Street"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="wh-city" className="mb-1.5 block text-xs font-semibold text-ink">
                      City
                    </label>
                    <input
                      id="wh-city"
                      type="text"
                      maxLength={80}
                      value={whCity}
                      onChange={(e) => setWhCity(e.target.value)}
                      placeholder="e.g. Bengaluru"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>

                  <div>
                    <label htmlFor="wh-state" className="mb-1.5 block text-xs font-semibold text-ink">
                      State
                    </label>
                    <select
                      id="wh-state"
                      value={whState}
                      onChange={(e) => setWhState(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    >
                      {INDIAN_GST_STATES.map((st) => (
                        <option key={st.code} value={st.code}>
                          {st.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="wh-pincode" className="mb-1.5 block text-xs font-semibold text-ink">
                      Pincode
                    </label>
                    <input
                      id="wh-pincode"
                      type="text"
                      maxLength={12}
                      value={whPincode}
                      onChange={(e) => setWhPincode(e.target.value)}
                      placeholder="560038"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                </div>
              </div>

              {/* Framed GPS Pin & Interactive Map Card */}
              <div className="overflow-hidden rounded-xl border border-line bg-bg/45">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 bg-surface/85 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/12 text-sky-700 ring-1 ring-sky-500/20 dark:text-sky-300">
                      <MapPin size={14} />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-ink">GPS Pin &amp; Coordinates</div>
                      <p className="text-[11px] text-muted">
                        Click the map, drag the marker, or enter coordinates directly.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
                      <span>Lat</span>
                      <input
                        type="number"
                        step="0.000001"
                        value={whLat}
                        onChange={(e) => setWhLat(Number(e.target.value) || 0)}
                        aria-label="Warehouse Latitude"
                        className="h-8 w-28 rounded-lg border border-line bg-surface px-2 font-mono text-xs tabular-nums text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted">
                      <span>Lng</span>
                      <input
                        type="number"
                        step="0.000001"
                        value={whLng}
                        onChange={(e) => setWhLng(Number(e.target.value) || 0)}
                        aria-label="Warehouse Longitude"
                        className="h-8 w-28 rounded-lg border border-line bg-surface px-2 font-mono text-xs tabular-nums text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={locatingGps}
                      onClick={handleUseCurrentLocation}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft/80 px-2.5 text-[11.5px] font-semibold text-accent-strong transition hover:border-accent hover:bg-accent hover:text-accent-ink disabled:opacity-50"
                    >
                      {locatingGps ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Crosshair size={12} />
                      )}
                      <span>Current location</span>
                    </button>
                  </div>
                </div>

                <div className="relative isolate overflow-hidden rounded-xl rounded-t-none">
                  <PinMap
                    lat={whLat}
                    lng={whLng}
                    editable
                    className="h-64 w-full"
                    onChange={({ lat, lng }) => {
                      setWhLat(lat);
                      setWhLng(lng);
                    }}
                  />
                </div>
              </div>

              {/* Online Delivery Coverage Panel — revealed cleanly when Accepts Online Orders is ON */}
              {whAcceptsOnline ? (
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 space-y-4 dark:border-emerald-500/25 dark:bg-emerald-950/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-300">
                        <Compass size={14} />
                      </span>
                      <div>
                        <h3 className="text-xs font-semibold text-ink">Online Delivery Coverage</h3>
                        <p className="text-[11px] text-muted">
                          Define how far this warehouse delivers and any explicit pincode whitelist.
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <span className="size-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25" />
                      Online Enabled
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="wh-radius" className="mb-1.5 block text-xs font-semibold text-ink">
                        Delivery Radius (km)
                      </label>
                      <div className="relative">
                        <input
                          id="wh-radius"
                          type="number"
                          min="0"
                          max="500"
                          step="0.5"
                          value={whRadiusKm}
                          onChange={(e) => setWhRadiusKm(e.target.value)}
                          placeholder="e.g. 10"
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-11 text-sm tabular-nums text-ink outline-none transition focus:border-accent"
                        />
                        <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-muted">
                          km
                        </span>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="wh-notes" className="mb-1.5 block text-xs font-semibold text-ink">
                        Service Area Notes
                      </label>
                      <input
                        id="wh-notes"
                        type="text"
                        maxLength={2000}
                        value={whNotes}
                        onChange={(e) => setWhNotes(e.target.value)}
                        placeholder="e.g. Indiranagar, Koramangala, HSR"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
                      />
                    </div>
                  </div>

                  {/* Serviceable Pincodes Tag Input */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label htmlFor="wh-pincodes-input" className="block text-xs font-semibold text-ink">
                        Serviceable Pincodes <span className="font-normal text-muted">(optional)</span>
                      </label>
                      {whPincodes.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setWhPincodes([])}
                          className="text-[11px] font-medium text-muted hover:text-ink cursor-pointer"
                        >
                          Clear all ({whPincodes.length})
                        </button>
                      ) : null}
                    </div>
                    <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 transition focus-within:border-accent">
                      {whPincodes.map((pin) => (
                        <span
                          key={pin}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200"
                        >
                          {pin}
                          <button
                            type="button"
                            onClick={() => setWhPincodes((prev) => prev.filter((item) => item !== pin))}
                            aria-label={`Remove pincode ${pin}`}
                            className="rounded p-0.5 text-emerald-700/80 hover:bg-emerald-100 hover:text-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-900/60 cursor-pointer"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                      <input
                        id="wh-pincodes-input"
                        type="text"
                        value={pincodeDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (/[,;]/.test(val)) {
                            commitPincodeDraft(val);
                          } else {
                            setPincodeDraft(val);
                          }
                        }}
                        onKeyDown={handlePincodeKeyDown}
                        onBlur={() => {
                          if (pincodeDraft.trim()) commitPincodeDraft(pincodeDraft);
                        }}
                        placeholder={
                          whPincodes.length === 0
                            ? "Type pincode and press Enter or comma (e.g. 560038, 560008)"
                            : "Add another pincode..."
                        }
                        className="min-w-[160px] flex-1 bg-transparent px-1 py-1 font-mono text-xs text-ink outline-none placeholder:font-sans placeholder:text-muted"
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      Leave empty to fulfill any order within the configured delivery radius.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 rounded-xl border border-line/80 bg-bg/50 px-3.5 py-2.5 text-xs text-muted">
                  <Info size={14} className="shrink-0 text-muted" />
                  <span>
                    Delivery radius and serviceable pincodes appear here when{" "}
                    <strong className="font-semibold text-ink">Accept Online Orders</strong> is enabled below.
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* CARD 3: OPERATING HOURS & FULFILLMENT CONTROLS */}
          <section
            id="wh-step-operations"
            className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 bg-bg/55 px-6 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300">
                  <Clock size={17} strokeWidth={1.85} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                    Operating Hours &amp; Fulfillment Controls
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Set dispatch operating hours, online order eligibility, and stock transfer automation.
                  </p>
                </div>
              </div>
              <span className="shrink-0 rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[11px] font-semibold text-muted">
                Step 3 of 3
              </span>
            </div>

            <div className="space-y-5 p-6">
              {/* Operating Hours + Sleek Shift Presets */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">Operating Hours</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SHIFT_PRESETS.map((preset) => {
                      const activePreset = whOpenTime === preset.open && whCloseTime === preset.close;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setWhOpenTime(preset.open);
                            setWhCloseTime(preset.close);
                          }}
                          className={`inline-flex h-7.5 cursor-pointer items-center rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                            activePreset
                              ? "border-accent bg-accent-soft/80 text-accent-strong ring-1 ring-accent/20"
                              : "border-line bg-bg/60 text-muted hover:bg-surface-muted hover:text-ink"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      Opening Time
                    </label>
                    <TimePicker
                      value={whOpenTime}
                      onChange={setWhOpenTime}
                      placeholder="Select opening time"
                      triggerClassName="h-10 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-ink">
                      Closing Time
                    </label>
                    <TimePicker
                      value={whCloseTime}
                      onChange={setWhCloseTime}
                      placeholder="Select closing time"
                      triggerClassName="h-10 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Fulfillment Toggles (ZERO native checkboxes) */}
              <div className="border-t border-line/70 pt-5 space-y-3">
                <SettingsToggleRow
                  title="Accept Online Orders"
                  description="Allow online storefront & app deliveries to be fulfilled from this warehouse."
                  checked={whAcceptsOnline}
                  onChange={setWhAcceptsOnline}
                />

                <SettingsToggleRow
                  title="Auto-Approve Stock Transfers"
                  description="Automatically approve inter-branch stock transfers involving this warehouse."
                  checked={whAutoApproveTransfers}
                  onChange={setWhAutoApproveTransfers}
                />
              </div>

              {/* Online Concurrency & Priority — shown when Accept Online Orders is ON */}
              {whAcceptsOnline ? (
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-line/80 bg-bg/55 p-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="wh-max-orders" className="mb-1.5 block text-xs font-semibold text-ink">
                      Max Concurrent Orders
                    </label>
                    <input
                      id="wh-max-orders"
                      type="number"
                      min="1"
                      max="10000"
                      step="1"
                      value={whMaxConcurrentOrders}
                      onChange={(e) => setWhMaxConcurrentOrders(e.target.value)}
                      placeholder="Unlimited"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm tabular-nums text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <p className="mt-1 text-[11px] text-muted">
                      Leave blank for unlimited concurrent active orders.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="wh-priority" className="mb-1.5 block text-xs font-semibold text-ink">
                      Online Routing Priority
                    </label>
                    <input
                      id="wh-priority"
                      type="number"
                      min="1"
                      max="999"
                      step="1"
                      value={whRoutingPriority}
                      onChange={(e) => setWhRoutingPriority(e.target.value)}
                      placeholder="100"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm tabular-nums text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <p className="mt-1 text-[11px] text-muted">
                      1 = highest priority when multiple hubs are equidistant (range 1–999).
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Initial Provisioning — Create Mode Only */}
              {mode === "create" ? (
                <div className="border-t border-line/70 pt-5 space-y-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">Starter Fulfillment Departments</span>
                      <span className="rounded-full border border-accent/20 bg-accent-soft/70 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent-strong">
                        {whStarterDepts.length} selected
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      Automatically provision these dispatch stations inside your new warehouse (at least one required).
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {STARTER_DEPT_PRESETS.map((preset) => {
                        const selected = whStarterDepts.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleStarterDepartment(preset)}
                            className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                              selected
                                ? "border-accent bg-accent-soft/80 text-accent-strong shadow-2xs"
                                : "border-line bg-surface text-muted hover:border-accent/40 hover:bg-bg hover:text-ink"
                            }`}
                          >
                            {selected ? <Check size={12.5} strokeWidth={2.5} /> : <Plus size={12.5} />}
                            <span>{preset}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingsToggleRow
                    title="Clone Active Catalog (Zero Stock)"
                    description="Sync active catalog items and prices from your default branch with 0 initial stock (receive stock via Purchase GRN or Transfer)."
                    checked={whCloneCatalog}
                    onChange={setWhCloneCatalog}
                  />
                </div>
              ) : null}
            </div>
          </section>
        </div>

        {/* RIGHT STICKY COLUMN */}
        <aside className="space-y-5 xl:sticky xl:top-20 xl:col-span-4">
          {/* Card 1: Real Live Warehouse Card Preview */}
          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
            <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-bg/55 px-4 py-3">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-accent">
                  Live Preview
                </div>
                <div className="text-xs font-medium text-muted">How it appears in Warehouses</div>
              </div>
              <span className="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-muted">
                {effectiveCode}
              </span>
            </div>

            <div className="bg-bg/35 p-4">
              {/* Miniature Replica of EntityCard-Inspired Warehouse Card */}
              <div
                className={`rounded-2xl border-2 bg-surface p-3.5 shadow-2xs transition ${
                  whAcceptsOnline
                    ? isInStoreHubMode
                      ? "border-sky-300/85 dark:border-sky-700/80"
                      : "border-emerald-300/85 dark:border-emerald-700/80"
                    : isInStoreHubMode
                      ? "border-amber-300/85 dark:border-amber-700/80"
                      : "border-violet-300/85 dark:border-violet-700/80"
                }`}
              >
                {/* Top Identity Row */}
                <div className="flex items-start gap-2.5">
                  <div
                    className={`flex size-11 shrink-0 items-center justify-center rounded-xl text-white shadow-2xs ${
                      whAcceptsOnline
                        ? isInStoreHubMode
                          ? "bg-sky-600"
                          : "bg-emerald-600"
                        : isInStoreHubMode
                          ? "bg-amber-600"
                          : "bg-violet-600"
                    }`}
                  >
                    {isInStoreHubMode ? (
                      <Store size={18} strokeWidth={2} />
                    ) : (
                      <Warehouse size={18} strokeWidth={2} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <div
                        className="truncate text-[14px] font-semibold text-ink"
                        title={whName.trim() || "Untitled Warehouse"}
                      >
                        {whName.trim() || "Untitled Warehouse"}
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                          whAcceptsOnline
                            ? isInStoreHubMode
                              ? "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : isInStoreHubMode
                              ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                              : "bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            whAcceptsOnline
                              ? isInStoreHubMode
                                ? "bg-sky-500"
                                : "bg-emerald-500"
                              : isInStoreHubMode
                                ? "bg-amber-500"
                                : "bg-violet-500"
                          }`}
                        />
                        {whAcceptsOnline
                          ? isInStoreHubMode
                            ? "Online Hub"
                            : "Online"
                          : isInStoreHubMode
                            ? "Backroom"
                            : "Storage"}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {effectiveCode}
                      {whManager.trim() ? ` · ${whManager.trim()}` : ""}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-faint">
                      {isInStoreHubMode ? (
                        <Store size={10.5} className="shrink-0" />
                      ) : (
                        <Warehouse size={10.5} className="shrink-0" />
                      )}
                      <span className="truncate">
                        {isInStoreHubMode ? "In-Store Backroom" : "Standalone Warehouse"}
                        {previewLinkedSummary ? ` · ${previewLinkedSummary}` : ""}
                      </span>
                    </p>
                  </div>
                </div>

                {/* Unified Tinted 3-Band Telemetry Preview */}
                <div className="mt-3 overflow-hidden rounded-xl border border-line/70 bg-surface-muted/55">
                  <div className="flex items-center justify-between gap-2 border-b border-line/60 px-3 py-1.5">
                    <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium text-ink">
                      <Clock size={12} className="shrink-0 text-muted" />
                      <span className="truncate tabular-nums">
                        {whOpenTime || "07:00"} – {whCloseTime || "22:00"}
                      </span>
                    </div>
                    {hasValidGps ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-500" />
                        GPS Pinned
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-3 divide-x divide-line/60 py-2.5 text-center">
                    <div className="px-1.5">
                      <p className="num text-[15px] font-semibold leading-tight text-ink">
                        {mode === "create" ? whStarterDepts.length : existingWh?.departments_count ?? 0}
                      </p>
                      <p className="mt-0.5 text-[9px] font-medium uppercase tracking-wider text-muted">
                        Depts
                      </p>
                    </div>
                    <div className="px-1.5">
                      <p className="num text-[15px] font-semibold leading-tight text-ink">
                        {linkedStoresSelected.length}
                      </p>
                      <p className="mt-0.5 text-[9px] font-medium uppercase tracking-wider text-muted">
                        Stores
                      </p>
                    </div>
                    <div className="px-1.5">
                      <p className="num truncate text-[15px] font-semibold leading-tight text-ink">
                        {whAcceptsOnline
                          ? hasValidPreviewRadius
                            ? `${whRadiusKm} km`
                            : "Any"
                          : shiftDurationLabel}
                      </p>
                      <p className="mt-0.5 text-[9px] font-medium uppercase tracking-wider text-muted">
                        {whAcceptsOnline ? "Radius" : "Hours"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-line/60 px-3 py-1.5">
                    <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted">
                      <MapPin size={11} className="shrink-0 text-muted" />
                      <span className="truncate">{summaryLocationText}</span>
                    </div>
                    {whAcceptsOnline && hasValidPreviewRadius ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-accent-soft px-1.5 py-0.5 text-[9.5px] font-semibold text-accent-strong tabular-nums">
                        <Compass size={9.5} />
                        {whRadiusKm} km
                      </span>
                    ) : whAutoApproveTransfers ? (
                      <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-[9.5px] font-semibold text-muted">
                        Auto-Transfer
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Miniature Semantic Footer Preview */}
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-indigo-200/80 bg-indigo-50/75 px-2.5 text-[10.5px] font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300">
                    <span>Manage Hub</span>
                    <ArrowRight size={11} />
                  </span>
                  <div className="flex items-center gap-1">
                    {isInStoreHubMode && primaryLinkedStore ? (
                      <span className="inline-flex size-7 items-center justify-center rounded-lg border border-emerald-200/70 bg-emerald-50/70 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                        <Zap size={12} />
                      </span>
                    ) : null}
                    <span className="inline-flex size-7 items-center justify-center rounded-lg border border-sky-200/70 bg-sky-50/70 text-sky-600 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300">
                      <Boxes size={12} />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2: Setup Readiness Checklist */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Setup Readiness</span>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                  readyCount === readinessItems.length
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "border-accent/20 bg-accent-soft/75 text-accent-strong"
                }`}
              >
                {readyCount} / {readinessItems.length} Ready
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.round((readyCount / readinessItems.length) * 100)}%` }}
              />
            </div>

            <ul className="space-y-1">
              {readinessItems.map((item) => (
                <li key={item.label}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(item.sectionId)}
                    className="group flex w-full cursor-pointer items-start justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-bg"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      {item.ready ? (
                        <CheckCircle2
                          size={15}
                          className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                        />
                      ) : (
                        <Circle size={15} className="mt-0.5 shrink-0 text-muted/45" />
                      )}
                      <div className="min-w-0">
                        <div className={`font-semibold ${item.ready ? "text-ink" : "text-muted"}`}>
                          {item.label}
                        </div>
                        <div className="truncate text-[11px] text-muted">{item.detail}</div>
                      </div>
                    </div>
                    <ChevronRight
                      size={13}
                      className="mt-0.5 shrink-0 text-muted/60 transition-transform group-hover:translate-x-0.5 group-hover:text-ink"
                    />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </form>

      {/* Sticky Bottom Action Bar */}
      <StickySettingsSaveBar
        formId="warehouse-studio-form"
        saving={saving}
        isDirty={isDirty}
        title={mode === "edit" ? whName.trim() || "Edit Warehouse" : "Create Warehouse"}
        saveLabel={mode === "edit" ? "Save Changes" : "Create Warehouse"}
        savingLabel={mode === "edit" ? "Saving warehouse..." : "Creating warehouse..."}
        dirtyLabel={mode === "edit" ? "Unsaved warehouse changes" : "Ready to create warehouse"}
        cleanLabel={
          mode === "edit"
            ? "No unsaved changes"
            : whName.trim()
              ? "Ready to create warehouse"
              : "Enter warehouse name to continue"
        }
        disabled={saving || !whName.trim()}
        onDiscard={mode === "edit" ? handleDiscard : undefined}
        discardLabel="Discard"
        enableShortcut
        unsavedGuardLabel="warehouse configuration"
        extraActions={
          <Link
            href="/inventory/warehouses"
            className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink transition hover:bg-surface-muted"
          >
            Cancel
          </Link>
        }
      />
    </div>
  );
}

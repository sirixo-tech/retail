"use client";

import {
  AlertCircle,
  ArrowLeft,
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
  Link2,
  Loader2,
  MapPin,
  Plus,
  Store,
  Warehouse,
  X,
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

const DEFAULT_LAT = 12.9716;
const DEFAULT_LNG = 77.5946;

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
      (pos) => {
        setWhLat(Number(pos.coords.latitude.toFixed(6)));
        setWhLng(Number(pos.coords.longitude.toFixed(6)));
        setLocatingGps(false);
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

  // Readiness checklist items
  const hasIdentity = whName.trim().length > 0;
  const hasLinkedStore = whLinkedStoreIds.length > 0;
  const hasLocationOrGps =
    Boolean(whCity.trim() || whAddress.trim() || whPincode.trim()) ||
    (Number.isFinite(whLat) && Number.isFinite(whLng));
  const hasHours = Boolean(whOpenTime && whCloseTime);

  const readinessItems = [
    {
      label: "Identity & Code",
      ready: hasIdentity,
      detail: hasIdentity
        ? `${whName.trim()}${whCode.trim() ? ` · ${whCode.trim().toUpperCase()}` : ""}`
        : "Enter warehouse name",
    },
    {
      label: "Linked Store",
      ready: hasLinkedStore,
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
      detail:
        [whCity.trim(), whPincode.trim()].filter(Boolean).join(" · ") ||
        (Number.isFinite(whLat) && Number.isFinite(whLng)
          ? `${whLat.toFixed(4)}, ${whLng.toFixed(4)}`
          : "Add city or GPS pin"),
    },
    {
      label: "Operating Hours",
      ready: hasHours,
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
        <div className="rounded-2xl border border-line bg-surface p-16 text-center">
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
        <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-4">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl border border-line bg-surface-muted text-muted">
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
      {/* Breadcrumb & Page Header */}
      <div className="space-y-3">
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

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink shadow-2xs">
              {whType === "in_store_hub" ? (
                <Store size={20} strokeWidth={1.75} />
              ) : (
                <Warehouse size={20} strokeWidth={1.75} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[22px] font-semibold tracking-tight text-ink">
                  {mode === "edit" ? `Edit ${existingWh?.name || "Warehouse"}` : "Create Warehouse"}
                </h1>
                {mode === "edit" && existingWh?.code ? (
                  <span className="rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-medium text-muted">
                    {existingWh.code}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[13.5px] text-muted">
                {mode === "edit"
                  ? "Update location identity, store links, GPS coverage, operating hours, and fulfillment rules."
                  : "Set up a standalone distribution hub or in-store backroom with GPS coverage and dispatch controls."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/inventory/warehouses"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
            >
              <ArrowLeft size={14} />
              Back to Warehouses
            </Link>
            {mode === "edit" && warehouseId ? (
              <Link
                href={`/inventory/warehouses/${warehouseId}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-muted transition hover:border-line-strong hover:text-ink"
              >
                <Boxes size={14} />
                Open Inventory
              </Link>
            ) : null}
          </div>
        </div>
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
        <div className="space-y-5 xl:col-span-8">
          {/* CARD 1: WAREHOUSE TYPE & IDENTITY */}
          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-5">
            <div className="flex items-start gap-3">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-muted font-mono text-xs font-semibold text-ink">
                1
              </span>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                  Warehouse Type &amp; Identity
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Choose whether this is a standalone facility or an in-store backroom, then name and link it to retail stores.
                </p>
              </div>
            </div>

            {/* 2-Card Segmented Radio Selector */}
            <div role="radiogroup" aria-label="Warehouse type" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                role="radio"
                aria-checked={whType === "warehouse"}
                onClick={() => handleTypeSwitch("warehouse")}
                className={`group relative flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition ${
                  whType === "warehouse"
                    ? "border-accent bg-accent-soft/35 ring-1 ring-accent"
                    : "border-line bg-surface hover:border-line-strong hover:bg-bg/40"
                }`}
              >
                <span
                  className={`flex size-9 shrink-0 items-center justify-center rounded-lg border transition ${
                    whType === "warehouse"
                      ? "border-accent/30 bg-accent-soft text-accent"
                      : "border-line bg-surface-muted text-ink"
                  }`}
                >
                  <Warehouse size={17} strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1 pr-5">
                  <div className="text-[13.5px] font-semibold text-ink">
                    Standalone / Central Warehouse
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Independent hub for bulk supplier stock, inter-branch transfers, and multi-store online dispatch.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`absolute right-3.5 top-3.5 flex size-4 items-center justify-center rounded-full border transition ${
                    whType === "warehouse"
                      ? "border-accent bg-accent"
                      : "border-line-strong bg-surface"
                  }`}
                >
                  {whType === "warehouse" ? (
                    <span className="size-1.5 rounded-full bg-accent-ink" />
                  ) : null}
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={whType === "in_store_hub"}
                onClick={() => handleTypeSwitch("in_store_hub")}
                className={`group relative flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition ${
                  whType === "in_store_hub"
                    ? "border-accent bg-accent-soft/35 ring-1 ring-accent"
                    : "border-line bg-surface hover:border-line-strong hover:bg-bg/40"
                }`}
              >
                <span
                  className={`flex size-9 shrink-0 items-center justify-center rounded-lg border transition ${
                    whType === "in_store_hub"
                      ? "border-accent/30 bg-accent-soft text-accent"
                      : "border-line bg-surface-muted text-ink"
                  }`}
                >
                  <Store size={17} strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1 pr-5">
                  <div className="text-[13.5px] font-semibold text-ink">
                    In-Store Backroom Hub
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Private stockroom inside one retail store, separated from POS shelves with 1-click shelf restock.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`absolute right-3.5 top-3.5 flex size-4 items-center justify-center rounded-full border transition ${
                    whType === "in_store_hub"
                      ? "border-accent bg-accent"
                      : "border-line-strong bg-surface"
                  }`}
                >
                  {whType === "in_store_hub" ? (
                    <span className="size-1.5 rounded-full bg-accent-ink" />
                  ) : null}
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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                      className="text-[11px] font-medium text-accent hover:underline cursor-pointer"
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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm uppercase text-ink outline-none transition focus:border-accent"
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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
                />
              </div>
            </div>

            {/* Linked Retail Store(s) */}
            <div className="border-t border-line/70 pt-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 size={14} className="text-muted" />
                  <span className="text-xs font-semibold text-ink">
                    {whType === "in_store_hub"
                      ? "Parent Retail Store"
                      : "Linked Retail Stores"}
                  </span>
                  <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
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
                      className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink transition hover:border-accent/40 hover:text-accent"
                    >
                      <Copy size={12} />
                      Copy address &amp; GPS from {primaryLinkedStore.name}
                    </button>
                  ) : null}

                  {whType === "warehouse" && retailStores.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setWhLinkedStoreIds(retailStores.map((s) => s.id))}
                      className="text-[11.5px] font-medium text-accent hover:underline cursor-pointer"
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
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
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
                        className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition ${
                          selected
                            ? "border-accent bg-accent-soft/35 text-ink"
                            : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Store size={14} className={selected ? "shrink-0 text-accent" : "shrink-0 text-muted"} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-ink">{store.name}</span>
                              {store.code ? (
                                <span className="shrink-0 rounded border border-line bg-bg px-1 py-0.5 font-mono text-[10px] text-muted">
                                  {store.code}
                                </span>
                              ) : null}
                            </div>
                            {store.city ? (
                              <div className="truncate text-[11px] text-muted">{store.city}</div>
                            ) : null}
                          </div>
                        </div>

                        {whType === "in_store_hub" ? (
                          <span
                            aria-hidden="true"
                            className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition ${
                              selected ? "border-accent bg-accent" : "border-line-strong bg-surface"
                            }`}
                          >
                            {selected ? <span className="size-1.5 rounded-full bg-accent-ink" /> : null}
                          </span>
                        ) : (
                          <span
                            aria-hidden="true"
                            className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition ${
                              selected
                                ? "border-accent bg-accent text-accent-ink"
                                : "border-line-strong bg-surface"
                            }`}
                          >
                            {selected ? <Check size={11} strokeWidth={2.5} /> : null}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* CARD 2: LOCATION & DELIVERY COVERAGE */}
          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-5">
            <div className="flex items-start gap-3">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-muted font-mono text-xs font-semibold text-ink">
                2
              </span>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                  Location &amp; Delivery Coverage
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Enter the facility address and pin exact GPS coordinates for proximity routing and transfer logistics.
                </p>
              </div>
            </div>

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
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm text-ink outline-none transition focus:border-accent"
                  />
                </div>
              </div>
            </div>

            {/* Interactive Map + Manual Coordinates */}
            <div className="space-y-3 rounded-xl border border-line bg-bg/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <MapPin size={14} className="text-muted" />
                    <span>GPS Pin &amp; Coordinates</span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Click the map, drag the marker, or enter coordinates directly.
                  </p>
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
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink transition hover:border-line-strong hover:bg-surface-muted disabled:opacity-50"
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

              <div className="relative isolate overflow-hidden rounded-xl">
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

            {/* Delivery Coverage Controls — revealed cleanly when Accepts Online Orders is ON */}
            {whAcceptsOnline ? (
              <div className="border-t border-line/70 pt-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-ink">Online Delivery Coverage</h3>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      Define how far this warehouse delivers and any explicit pincode whitelist.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                    <span className="size-1.5 rounded-full bg-emerald-500" />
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
                        className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-xs font-medium text-ink"
                      >
                        {pin}
                        <button
                          type="button"
                          onClick={() => setWhPincodes((prev) => prev.filter((item) => item !== pin))}
                          aria-label={`Remove pincode ${pin}`}
                          className="rounded p-0.5 text-muted hover:bg-bg hover:text-ink cursor-pointer"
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
              <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-bg/50 px-3.5 py-2.5 text-xs text-muted">
                <Info size={14} className="shrink-0 text-muted" />
                <span>
                  Delivery radius and serviceable pincodes appear here when{" "}
                  <strong className="font-medium text-ink">Accept Online Orders</strong> is enabled below.
                </span>
              </div>
            )}
          </section>

          {/* CARD 3: OPERATING HOURS & FULFILLMENT CONTROLS */}
          <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-5">
            <div className="flex items-start gap-3">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-muted font-mono text-xs font-semibold text-ink">
                3
              </span>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                  Operating Hours &amp; Fulfillment Controls
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Set dispatch operating hours, online order eligibility, and stock transfer automation.
                </p>
              </div>
            </div>

            {/* Operating Hours */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">Operating Hours</span>
                <div className="flex items-center gap-2 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => {
                      setWhOpenTime("07:00");
                      setWhCloseTime("22:00");
                    }}
                    className="font-medium text-muted transition hover:text-accent cursor-pointer"
                  >
                    07:00 – 22:00
                  </button>
                  <span className="text-faint">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setWhOpenTime("09:00");
                      setWhCloseTime("21:00");
                    }}
                    className="font-medium text-muted transition hover:text-accent cursor-pointer"
                  >
                    09:00 – 21:00
                  </button>
                  <span className="text-faint">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setWhOpenTime("00:00");
                      setWhCloseTime("23:59");
                    }}
                    className="font-medium text-muted transition hover:text-accent cursor-pointer"
                  >
                    24 Hours
                  </button>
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
              <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-sm tabular-nums text-ink outline-none transition focus:border-accent"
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
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-sm tabular-nums text-ink outline-none transition focus:border-accent"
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
                  <div className="text-xs font-semibold text-ink">Starter Fulfillment Departments</div>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Automatically provision these dispatch stations inside your new warehouse (at least one required).
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {STARTER_DEPT_PRESETS.map((preset) => {
                      const selected = whStarterDepts.includes(preset);
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleStarterDepartment(preset)}
                          className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                            selected
                              ? "border-accent bg-accent-soft/50 text-accent"
                              : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink"
                          }`}
                        >
                          {selected ? <Check size={12.5} strokeWidth={2.25} /> : <Plus size={12.5} />}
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
          </section>
        </div>

        {/* RIGHT STICKY COLUMN */}
        <aside className="space-y-4 xl:sticky xl:top-20 xl:col-span-4">
          {/* Live Summary Card */}
          <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Live Summary
              </span>
              {whAcceptsOnline ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Online
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-muted/70 px-2.5 py-0.5 text-[11px] font-medium text-muted">
                  <span className="size-1.5 rounded-full bg-muted/60" />
                  Storage
                </span>
              )}
            </div>

            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-muted text-ink">
                {whType === "in_store_hub" ? (
                  <Store size={18} strokeWidth={1.75} />
                ) : (
                  <Warehouse size={18} strokeWidth={1.75} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <div className="truncate text-[14.5px] font-semibold tracking-tight text-ink">
                    {whName.trim() || "Untitled Warehouse"}
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted">
                    {effectiveCode}
                  </span>
                  <span className="text-xs text-muted">
                    {whType === "in_store_hub" ? "In-Store Backroom" : "Standalone Warehouse"}
                  </span>
                </div>
              </div>
            </div>

            <dl className="divide-y divide-line/60 border-t border-line/70 text-xs">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-muted">
                  <Link2 size={13} />
                  <span>Linked Stores</span>
                </dt>
                <dd className="truncate font-medium text-ink">
                  {linkedStoresSelected.length === 0
                    ? "None"
                    : linkedStoresSelected.length === 1
                      ? linkedStoresSelected[0].name
                      : `${linkedStoresSelected.length} stores`}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-muted">
                  <MapPin size={13} />
                  <span>Location</span>
                </dt>
                <dd className="flex items-center gap-1.5 truncate font-medium text-ink">
                  <span className="truncate">{summaryLocationText}</span>
                  {hasValidGps ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-200/70 bg-emerald-50/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300">
                      <span className="size-1 rounded-full bg-emerald-500" />
                      GPS
                    </span>
                  ) : null}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-muted">
                  <Clock size={13} />
                  <span>Hours</span>
                </dt>
                <dd className="tabular-nums font-medium text-ink">
                  {whOpenTime || "07:00"} – {whCloseTime || "22:00"}
                </dd>
              </div>

              {whAcceptsOnline ? (
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="flex items-center gap-1.5 text-muted">
                    <Compass size={13} />
                    <span>Delivery Radius</span>
                  </dt>
                  <dd className="tabular-nums font-medium text-ink">
                    {whRadiusKm && Number(whRadiusKm) > 0 ? `${whRadiusKm} km` : "Unlimited"}
                    {whPincodes.length > 0 ? ` · ${whPincodes.length} pins` : ""}
                  </dd>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-muted">Stock Transfers</dt>
                <dd className="font-medium text-ink">
                  {whAutoApproveTransfers ? "Auto-approved" : "Manual approval"}
                </dd>
              </div>

              {mode === "create" ? (
                <div className="flex items-center justify-between gap-3 pt-2.5">
                  <dt className="text-muted">Starter Departments</dt>
                  <dd className="tabular-nums font-medium text-ink">{whStarterDepts.length} selected</dd>
                </div>
              ) : null}
            </dl>
          </div>

          {/* Setup Readiness Checklist */}
          <div className="rounded-2xl border border-line bg-surface p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Setup Readiness</span>
              <span className="tabular-nums text-xs font-medium text-muted">
                {readyCount} / {readinessItems.length}
              </span>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${Math.round((readyCount / readinessItems.length) * 100)}%` }}
              />
            </div>

            <ul className="space-y-2.5 pt-0.5">
              {readinessItems.map((item) => (
                <li key={item.label} className="flex items-start gap-2.5 text-xs">
                  {item.ready ? (
                    <CheckCircle2
                      size={15}
                      className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                    />
                  ) : (
                    <Circle size={15} className="mt-0.5 shrink-0 text-muted/45" />
                  )}
                  <div className="min-w-0">
                    <div className={`font-medium ${item.ready ? "text-ink" : "text-muted"}`}>
                      {item.label}
                    </div>
                    <div className="truncate text-[11px] text-muted">{item.detail}</div>
                  </div>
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

"use client";

import { formatInr } from "@selfx/types";
import { notify } from "@selfx/ui";
import {
  AlertTriangle,
  Bike,
  Car,
  Clock,
  ExternalLink,
  LocateFixed,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Phone,
  RefreshCw,
  Store,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSmartPoll } from "../../../lib/use-smart-poll";

type DeliveryMapOrder = {
  id: string;
  store_id?: string | null;
  store_name?: string | null;
  number: string;
  token_number?: number | null;
  token_display?: string | null;
  status: string;
  delivery_status: string;
  fulfillment: string;
  customer_name: string;
  customer_phone?: string | null;
  total_paise: number;
  payment_method: string;
  payment_status: string;
  delivery_staff_id?: string | null;
  delivery_staff_name?: string | null;
  delivery_staff_phone?: string | null;
  delivery_staff_vehicle?: string | null;
  delivery_staff_vehicle_type?: string | null;
  delivery_staff_vehicle_number?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
  driver_is_online?: boolean | null;
  driver_lat?: number | string | null;
  driver_lng?: number | string | null;
  driver_location_updated_at?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  live_location_url?: string | null;
  address: string;
  city?: string | null;
  pincode?: string | null;
  landmark?: string | null;
  created_at: string;
  updated_at?: string | null;
};

type RawDriverRecord = {
  id: string;
  user_id?: string | null;
  name?: string | null;
  display_name?: string | null;
  phone?: string | null;
  email?: string | null;
  vehicle?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
  is_online?: boolean | null;
  driver_is_online?: boolean | null;
  last_lat?: number | string | null;
  last_lng?: number | string | null;
  current_lat?: number | string | null;
  current_lng?: number | string | null;
  driver_lat?: number | string | null;
  driver_lng?: number | string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  last_location_at?: string | null;
  location_updated_at?: string | null;
  gps_updated_at?: string | null;
  driver_location_updated_at?: string | null;
  active_orders_count?: number | null;
  delivered_count?: number | null;
};

type DeliveryDriver = {
  id: string;
  name: string;
  phone: string | null;
  vehicle_type: string;
  vehicle_number: string | null;
  is_online: boolean | null;
  lat: number | null;
  lng: number | null;
  location_updated_at: string | null;
  active_orders_count: number;
};

type BranchRow = {
  id: string;
  name: string;
  is_default?: boolean;
  lat?: number | string | null;
  lng?: number | string | null;
};

type StatusBucket =
  | "active"
  | "ready"
  | "assigned"
  | "out_for_delivery"
  | "arrived"
  | "failed"
  | "delivered";

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function parseCoord(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function normalizeDriverRecord(raw: RawDriverRecord): DeliveryDriver {
  const vehicleType =
    (raw.vehicle_type || raw.driver_vehicle_type || raw.vehicle || "Motorcycle").trim() ||
    "Motorcycle";
  const vehicleNumber = (raw.vehicle_number || raw.driver_vehicle_number || "").trim() || null;
  const isOnline =
    typeof raw.is_online === "boolean"
      ? raw.is_online
      : typeof raw.driver_is_online === "boolean"
      ? raw.driver_is_online
      : null;
  const lat = parseCoord(
    raw.last_lat ?? raw.current_lat ?? raw.driver_lat ?? raw.lat ?? raw.latitude,
  );
  const lng = parseCoord(
    raw.last_lng ?? raw.current_lng ?? raw.driver_lng ?? raw.lng ?? raw.longitude,
  );
  const locationUpdatedAt =
    raw.last_location_at ??
    raw.location_updated_at ??
    raw.gps_updated_at ??
    raw.driver_location_updated_at ??
    null;

  return {
    id: String(raw.id),
    name: String(raw.name || raw.display_name || "Rider"),
    phone: raw.phone ? String(raw.phone) : null,
    vehicle_type: vehicleType,
    vehicle_number: vehicleNumber,
    is_online: isOnline,
    lat: lat !== null && lng !== null ? lat : null,
    lng: lat !== null && lng !== null ? lng : null,
    location_updated_at: locationUpdatedAt,
    active_orders_count: typeof raw.active_orders_count === "number" ? raw.active_orders_count : 0,
  };
}

function mergeDrivers(primary: RawDriverRecord[], secondary: RawDriverRecord[]): DeliveryDriver[] {
  const map = new Map<string, DeliveryDriver>();

  for (const row of secondary) {
    if (!row?.id) continue;
    map.set(String(row.id), normalizeDriverRecord(row));
  }

  for (const row of primary) {
    if (!row?.id) continue;
    const normalized = normalizeDriverRecord(row);
    const existing = map.get(normalized.id);
    if (!existing) {
      map.set(normalized.id, normalized);
    } else {
      map.set(normalized.id, {
        ...existing,
        ...normalized,
        vehicle_type: normalized.vehicle_type || existing.vehicle_type,
        vehicle_number: normalized.vehicle_number ?? existing.vehicle_number,
        is_online: normalized.is_online !== null ? normalized.is_online : existing.is_online,
        lat: normalized.lat !== null ? normalized.lat : existing.lat,
        lng: normalized.lng !== null ? normalized.lng : existing.lng,
        location_updated_at: normalized.location_updated_at ?? existing.location_updated_at,
        active_orders_count: normalized.active_orders_count || existing.active_orders_count,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const aOnline = a.is_online === false ? 0 : 1;
    const bOnline = b.is_online === false ? 0 : 1;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return a.name.localeCompare(b.name);
  });
}

function gpsFreshness(lat: number | null, lng: number | null, updatedAt: string | null): {
  state: "live" | "stale" | "none";
  label: string;
} {
  if (lat === null || lng === null) {
    return { state: "none", label: "No GPS" };
  }
  if (!updatedAt) {
    return { state: "live", label: "GPS Live" };
  }
  const ts = new Date(updatedAt).getTime();
  if (!Number.isFinite(ts)) {
    return { state: "live", label: "GPS Live" };
  }
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (mins <= 5) {
    return { state: "live", label: mins < 1 ? "GPS Live" : `GPS Live · ${mins}m ago` };
  }
  if (mins < 60) {
    return { state: "stale", label: `GPS · ${mins}m ago` };
  }
  return { state: "stale", label: `GPS · ${Math.floor(mins / 60)}h ago` };
}

function VehicleIcon({ vehicleType, size = 12 }: { vehicleType?: string | null; size?: number }) {
  const v = (vehicleType || "").toLowerCase();
  if (v.includes("van") || v.includes("truck")) return <Truck size={size} />;
  if (v.includes("car") || v.includes("sedan")) return <Car size={size} />;
  if (v.includes("ev") || v.includes("electric")) return <Zap size={size} />;
  return <Bike size={size} />;
}

function isOrderUnconfirmed(order: DeliveryMapOrder): boolean {
  const st = (order.status || "").toLowerCase();
  return st === "placed" || st === "awaiting_payment";
}

function isOrderDelivered(order: DeliveryMapOrder): boolean {
  const st = (order.status || "").toLowerCase();
  const ds = (order.delivery_status || "").toLowerCase();
  return st === "delivered" || ds === "delivered";
}

function isOrderFailed(order: DeliveryMapOrder): boolean {
  const st = (order.status || "").toLowerCase();
  const ds = (order.delivery_status || "").toLowerCase();
  return st === "failed" || ds === "failed";
}

function orderFilterStage(order: DeliveryMapOrder): StatusBucket {
  const st = (order.status || "").toLowerCase();
  const ds = (order.delivery_status || "").toLowerCase();
  if (ds === "failed" || st === "failed") return "failed";
  if (ds === "delivered" || st === "delivered") return "delivered";
  if (ds === "arrived" || st === "arrived") return "arrived";
  if (ds === "out_for_delivery" || st === "out_for_delivery") return "out_for_delivery";
  if (ds === "assigned" || st === "partner_assigned") return "assigned";
  if (st === "ready") return "ready";
  return "active";
}

function statusPillInfo(order: DeliveryMapOrder): { label: string; cls: string } {
  const st = (order.status || "").toLowerCase();
  const ds = (order.delivery_status || "").toLowerCase();

  if (ds === "failed" || st === "failed") {
    return {
      label: "Failed",
      cls: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300",
    };
  }
  if (ds === "delivered" || st === "delivered") {
    return {
      label: "Delivered",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
    };
  }
  if (ds === "arrived" || st === "arrived") {
    return {
      label: "Arrived",
      cls: "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300",
    };
  }
  if (ds === "out_for_delivery" || st === "out_for_delivery") {
    return {
      label: "Out for Delivery",
      cls: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
    };
  }
  if (ds === "assigned" || st === "partner_assigned") {
    return {
      label: "Partner Assigned",
      cls: "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300",
    };
  }
  if (st === "ready") {
    return {
      label: "Ready for Dispatch",
      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
    };
  }
  if (st === "packing") {
    return {
      label: "Packing",
      cls: "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300",
    };
  }
  if (st === "accepted") {
    return {
      label: "Accepted",
      cls: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300",
    };
  }
  if (st === "awaiting_payment") {
    return {
      label: "Awaiting Payment",
      cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
    };
  }
  return {
    label: "Placed",
    cls: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
  };
}

function relativeMinutesLabel(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "Just now";
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function shortPinLabel(order: DeliveryMapOrder): string {
  if (order.token_display) {
    return `#${String(order.token_display).replace(/^#/, "")}`;
  }
  const numPart = String(order.number || "").split("-").pop() || order.number;
  return `#${numPart.slice(-4)}`;
}

function buildMarkerSvgDataUrl(
  label: string,
  variant: "selected" | "order" | "store" | "driver",
): string {
  const palette =
    variant === "selected"
      ? { bg: "#0f172a", border: "#f97316" }
      : variant === "driver"
      ? { bg: "#2563eb", border: "#38bdf8" }
      : variant === "store"
      ? { bg: "#059669", border: "#ffffff" }
      : { bg: "#d97706", border: "#ffffff" };

  const safeLabel = label.replace(/[<>&"]/g, "");
  const width = Math.max(60, safeLabel.length * 7.5 + 22);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="34" viewBox="0 0 ${width} 34">
    <rect x="2" y="2" width="${width - 4}" height="24" rx="12" fill="${palette.bg}" stroke="${palette.border}" stroke-width="2"/>
    <path d="M${width / 2 - 5} 26 L${width / 2} 33 L${width / 2 + 5} 26 Z" fill="${palette.bg}"/>
    <text x="${width / 2}" y="18" text-anchor="middle" fill="#ffffff" font-family="Inter,system-ui,sans-serif" font-size="11" font-weight="600">${safeLabel}</text>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function destinationMapsUrl(
  order: DeliveryMapOrder,
  storeLat: number | null,
  storeLng: number | null,
): string {
  if (order.live_location_url) return order.live_location_url;
  const lat = order.latitude !== null && order.latitude !== undefined ? Number(order.latitude) : NaN;
  const lng = order.longitude !== null && order.longitude !== undefined ? Number(order.longitude) : NaN;
  const dest =
    Number.isFinite(lat) && Number.isFinite(lng)
      ? `${lat},${lng}`
      : encodeURIComponent([order.address, order.city, order.pincode].filter(Boolean).join(", "));
  const originParam =
    storeLat !== null && storeLng !== null ? `&origin=${storeLat},${storeLng}` : "";
  return `https://www.google.com/maps/dir/?api=1${originParam}&destination=${dest}&travelmode=driving`;
}

export default function OnlineStoreDeliveryMapPage() {
  const [allOrders, setAllOrders] = useState<DeliveryMapOrder[]>([]);
  const [drivers, setDrivers] = useState<DeliveryDriver[]>([]);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusBucket>("active");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [focusedDriverId, setFocusedDriverId] = useState<string | null>(null);
  const [riderDraftByOrder, setRiderDraftByOrder] = useState<Record<string, string>>({});
  const [assigningOrderId, setAssigningOrderId] = useState<string | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState<string | null>(null);
  const [mapsSdkReady, setMapsSdkReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [storeCoords, setStoreCoords] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null,
  });

  const initialQueryOrderIdRef = useRef<string | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapInstanceRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markersRef = useRef<any[]>([]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const linkedOrderId = params.get("orderId");
    if (linkedOrderId) {
      initialQueryOrderIdRef.current = linkedOrderId;
      setSelectedOrderId(linkedOrderId);
    }
  }, []);

  const loadDeliveryMapData = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    setLoadError(null);

    try {
      const [ordersRes, driversRes, storesRes, mapsRes, meRes] = await Promise.all([
        fetch("/api/v1/delivery/orders?fulfillment=delivery", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/delivery/drivers", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch("/api/v1/stores", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch("/api/v1/public/maps", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
        fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);

      if (ordersRes.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (ordersRes.status === 403) {
        const errBody = (await ordersRes.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        setLoadError(
          errBody?.error?.message ??
            errBody?.message ??
            "You don't have permission to view the delivery map. Contact your store owner if you need access.",
        );
        return;
      }

      let ridersFromOrders: RawDriverRecord[] = [];
      let ridersFromDriversApi: RawDriverRecord[] = [];

      if (ordersRes.ok) {
        const oBody = (await ordersRes.json()) as {
          data?: { orders?: DeliveryMapOrder[]; available_riders?: RawDriverRecord[] };
        };
        const raw = oBody.data?.orders ?? [];
        ridersFromOrders = oBody.data?.available_riders ?? [];

        const deliveryOrders = raw.filter(
          (o) =>
            (o.fulfillment || "delivery") === "delivery" &&
            !["picked_up", "cancelled", "rejected", "voided"].includes(
              String(o.status || "").toLowerCase(),
            ),
        );
        setAllOrders(deliveryOrders);

        const linkedId = initialQueryOrderIdRef.current;
        if (linkedId) {
          const linked = deliveryOrders.find((o) => o.id === linkedId);
          if (linked && isOrderDelivered(linked)) {
            setStatusFilter("delivered");
          }
          initialQueryOrderIdRef.current = null;
        }

        const activeOnly = deliveryOrders.filter((o) => !isOrderDelivered(o));
        setSelectedOrderId((prev) =>
          prev && deliveryOrders.some((o) => o.id === prev)
            ? prev
            : activeOnly[0]?.id ?? deliveryOrders[0]?.id ?? null,
        );
      }

      if (driversRes && driversRes.ok) {
        const dBody = (await driversRes.json()) as { data?: { drivers?: RawDriverRecord[] } };
        ridersFromDriversApi = dBody.data?.drivers ?? [];
      }

      setDrivers(mergeDrivers(ridersFromDriversApi, ridersFromOrders));

      let activeStoreId: string | null = null;
      if (meRes && meRes.ok) {
        const meBody = (await meRes.json()) as { data?: { store?: { id?: string } } };
        activeStoreId = meBody.data?.store?.id ?? null;
      }

      let activeBranchRow: BranchRow | null = null;
      if (storesRes.ok) {
        const sBody = (await storesRes.json()) as {
          data?: { stores?: BranchRow[]; stats?: { active_location_id?: string } };
        };
        const branchList = sBody.data?.stores ?? [];
        setBranches(branchList);
        if (!activeStoreId) {
          activeStoreId =
            sBody.data?.stats?.active_location_id ??
            branchList.find((b) => b.is_default)?.id ??
            branchList[0]?.id ??
            null;
        }
        activeBranchRow =
          branchList.find((b) => b.id === activeStoreId) ??
          branchList.find((b) => b.is_default) ??
          branchList[0] ??
          null;
      }

      const canonicalLat =
        activeBranchRow?.lat !== undefined && activeBranchRow?.lat !== null && activeBranchRow.lat !== ""
          ? Number(activeBranchRow.lat)
          : NaN;
      const canonicalLng =
        activeBranchRow?.lng !== undefined && activeBranchRow?.lng !== null && activeBranchRow.lng !== ""
          ? Number(activeBranchRow.lng)
          : NaN;
      const hasCanonicalStoreGps =
        Number.isFinite(canonicalLat) &&
        Number.isFinite(canonicalLng) &&
        !(canonicalLat === 0 && canonicalLng === 0);

      if (hasCanonicalStoreGps) {
        setStoreCoords({ lat: canonicalLat, lng: canonicalLng });
      } else if (activeStoreId) {
        const receiptRes = await fetch(`/api/v1/stores/${activeStoreId}/receipt`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null);
        if (receiptRes && receiptRes.ok) {
          const recBody = (await receiptRes.json()) as {
            data?: {
              online_store_settings?: {
                contact?: { storeLatitude?: number; storeLongitude?: number };
              };
            };
          };
          const contact = recBody.data?.online_store_settings?.contact;
          const latNum =
            contact?.storeLatitude !== undefined && contact?.storeLatitude !== null
              ? Number(contact.storeLatitude)
              : NaN;
          const lngNum =
            contact?.storeLongitude !== undefined && contact?.storeLongitude !== null
              ? Number(contact.storeLongitude)
              : NaN;
          if (Number.isFinite(latNum) && Number.isFinite(lngNum) && !(latNum === 0 && lngNum === 0)) {
            setStoreCoords({ lat: latNum, lng: lngNum });
          }
        }
      }

      if (mapsRes && mapsRes.ok) {
        const mBody = (await mapsRes.json()) as {
          data?: { api_key?: string | null; google_maps_api_key?: string | null };
        };
        const key = mBody.data?.api_key ?? mBody.data?.google_maps_api_key ?? null;
        if (key) setMapsApiKey(key);
      }

      setLastUpdated(new Date());
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDeliveryMapData(false);
  }, [loadDeliveryMapData]);

  useSmartPoll(
    async () => {
      await loadDeliveryMapData(true);
    },
    15_000,
    { immediate: false },
  );

  // Load Google Maps SDK when API key is configured in Super Admin
  useEffect(() => {
    if (!mapsApiKey || typeof window === "undefined") {
      setMapsSdkReady(false);
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if ((window as any).google?.maps) {
      setMapsSdkReady(true);
      return;
    }
    const scriptId = "selfx-online-delivery-gmaps";
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(mapsApiKey)}&libraries=geometry`;
      script.async = true;
      script.defer = true;
      script.onload = () => setMapsSdkReady(true);
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", () => setMapsSdkReady(true));
    }
  }, [mapsApiKey]);

  const driversById = useMemo(() => {
    const map = new Map<string, DeliveryDriver>();
    for (const d of drivers) {
      map.set(d.id, d);
    }
    return map;
  }, [drivers]);

  const activeOrders = useMemo(
    () => allOrders.filter((o) => !isOrderDelivered(o)),
    [allOrders],
  );

  const statusCounts = useMemo(() => {
    const counts = {
      active: 0,
      ready: 0,
      assigned: 0,
      out_for_delivery: 0,
      arrived: 0,
      failed: 0,
      delivered: 0,
    };
    for (const order of allOrders) {
      const bucket = orderFilterStage(order);
      if (bucket === "delivered") {
        counts.delivered += 1;
      } else {
        counts.active += 1;
        if (bucket !== "active") {
          counts[bucket] += 1;
        }
      }
    }
    return counts;
  }, [allOrders]);

  const filteredOrders = useMemo(() => {
    if (statusFilter === "active") return activeOrders;
    if (statusFilter === "delivered") return allOrders.filter((o) => isOrderDelivered(o));
    return allOrders.filter((o) => orderFilterStage(o) === statusFilter);
  }, [allOrders, activeOrders, statusFilter]);

  const selectedOrder = useMemo(
    () =>
      filteredOrders.find((o) => o.id === selectedOrderId) ??
      filteredOrders[0] ??
      null,
    [filteredOrders, selectedOrderId],
  );

  const focusedDriver = useMemo(
    () => (focusedDriverId ? driversById.get(focusedDriverId) ?? null : null),
    [focusedDriverId, driversById],
  );

  async function handleAssignRider(order: DeliveryMapOrder) {
    if (isOrderUnconfirmed(order)) {
      notify.error("Confirm the order before assigning a delivery partner.");
      return;
    }
    const staffId = riderDraftByOrder[order.id] || order.delivery_staff_id || "";
    if (!staffId) {
      notify.error("Select a delivery partner first.");
      return;
    }

    setAssigningOrderId(order.id);
    try {
      const driverObj = driversById.get(staffId);
      const res = await fetch(
        `/api/v1/delivery/orders/${encodeURIComponent(order.id)}/assign`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": readXsrfToken(),
          },
          body: JSON.stringify({
            staff_id: staffId,
            staff_name: driverObj?.name,
            staff_phone: driverObj?.phone || undefined,
          }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        data?: { staff_name?: string };
        error?: { message?: string };
        message?: string;
      } | null;

      if (!res.ok) {
        notify.error(
          json?.error?.message || json?.message || "Could not assign delivery partner.",
        );
        return;
      }

      notify.success(
        `Assigned ${json?.data?.staff_name || driverObj?.name || "rider"} to #${order.number}.`,
      );
      await loadDeliveryMapData(true);
    } catch {
      notify.error("Network error while assigning rider.");
    } finally {
      setAssigningOrderId(null);
    }
  }

  // Render order pins + live driver GPS pins on Google Maps canvas
  useEffect(() => {
    if (!mapsSdkReady || !mapContainerRef.current || typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gmaps = (window as any).google?.maps;
    if (!gmaps) return;

    markersRef.current.forEach((m) => {
      if (m && typeof m.setMap === "function") m.setMap(null);
    });
    markersRef.current = [];

    const fallbackCenter = {
      lat: storeCoords.lat ?? 12.9716,
      lng: storeCoords.lng ?? 77.5946,
    };

    if (!mapInstanceRef.current) {
      mapInstanceRef.current = new gmaps.Map(mapContainerRef.current, {
        center: fallbackCenter,
        zoom: 14,
        disableDefaultUI: false,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
    }

    const map = mapInstanceRef.current;
    const bounds = new gmaps.LatLngBounds();
    let hasBoundsPoints = false;

    if (storeCoords.lat !== null && storeCoords.lng !== null) {
      const storePos = { lat: storeCoords.lat, lng: storeCoords.lng };
      const storeMarker = new gmaps.Marker({
        position: storePos,
        map,
        title: branches.find((b) => b.is_default)?.name || branches[0]?.name || "Store",
        icon: {
          url: buildMarkerSvgDataUrl("STORE", "store"),
          scaledSize: new gmaps.Size(64, 34),
          anchor: new gmaps.Point(32, 34),
        },
        zIndex: 1,
      });
      markersRef.current.push(storeMarker);
      bounds.extend(storePos);
      hasBoundsPoints = true;
    }

    // Live GPS rider pins
    for (const driver of drivers) {
      if (driver.lat === null || driver.lng === null) continue;
      const pos = { lat: driver.lat, lng: driver.lng };
      const shortName = driver.name.split(/\s+/)[0] || "Rider";
      const pinText = driver.vehicle_number
        ? `${shortName} · ${driver.vehicle_number.slice(-4)}`
        : shortName;
      const width = Math.max(66, pinText.length * 7.5 + 22);
      const marker = new gmaps.Marker({
        position: pos,
        map,
        title: `${driver.name} (${driver.vehicle_type}${driver.vehicle_number ? ` · ${driver.vehicle_number}` : ""})`,
        icon: {
          url: buildMarkerSvgDataUrl(pinText, "driver"),
          scaledSize: new gmaps.Size(width, 34),
          anchor: new gmaps.Point(width / 2, 34),
        },
        zIndex: focusedDriverId === driver.id ? 998 : 120,
      });
      marker.addListener("click", () => {
        setFocusedDriverId(driver.id);
      });
      markersRef.current.push(marker);
      bounds.extend(pos);
      hasBoundsPoints = true;
    }

    // Delivery destination pins
    for (const ord of filteredOrders) {
      const lat = ord.latitude !== null && ord.latitude !== undefined ? Number(ord.latitude) : NaN;
      const lng = ord.longitude !== null && ord.longitude !== undefined ? Number(ord.longitude) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const pos = { lat, lng };
      const isSel = selectedOrder?.id === ord.id;
      const label = shortPinLabel(ord);
      const width = Math.max(60, label.length * 7.5 + 22);
      const marker = new gmaps.Marker({
        position: pos,
        map,
        title: `#${ord.number} — ${ord.customer_name}`,
        icon: {
          url: buildMarkerSvgDataUrl(label, isSel ? "selected" : "order"),
          scaledSize: new gmaps.Size(width, 34),
          anchor: new gmaps.Point(width / 2, 34),
        },
        zIndex: isSel ? 999 : 50,
      });
      marker.addListener("click", () => {
        setFocusedDriverId(null);
        setSelectedOrderId(ord.id);
      });
      markersRef.current.push(marker);
      bounds.extend(pos);
      hasBoundsPoints = true;
    }

    if (focusedDriver && focusedDriver.lat !== null && focusedDriver.lng !== null) {
      map.panTo({ lat: focusedDriver.lat, lng: focusedDriver.lng });
      map.setZoom(15);
      return;
    }

    if (hasBoundsPoints) {
      map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
      const listener = gmaps.event.addListenerOnce(map, "idle", () => {
        if (map.getZoom() > 16) map.setZoom(16);
      });
      return () => {
        gmaps.event.removeListener(listener);
      };
    }
  }, [
    mapsSdkReady,
    filteredOrders,
    drivers,
    selectedOrder?.id,
    focusedDriverId,
    focusedDriver,
    storeCoords.lat,
    storeCoords.lng,
    branches,
  ]);

  const embedQuery = useMemo(() => {
    if (focusedDriver && focusedDriver.lat !== null && focusedDriver.lng !== null) {
      return `${focusedDriver.lat},${focusedDriver.lng}`;
    }
    if (selectedOrder) {
      const lat =
        selectedOrder.latitude !== null && selectedOrder.latitude !== undefined
          ? Number(selectedOrder.latitude)
          : NaN;
      const lng =
        selectedOrder.longitude !== null && selectedOrder.longitude !== undefined
          ? Number(selectedOrder.longitude)
          : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return `${lat},${lng}`;
      }
      const addr = [selectedOrder.address, selectedOrder.city, selectedOrder.pincode]
        .filter(Boolean)
        .join(", ");
      if (addr) return addr;
    }
    if (storeCoords.lat !== null && storeCoords.lng !== null) {
      return `${storeCoords.lat},${storeCoords.lng}`;
    }
    return "India";
  }, [focusedDriver, selectedOrder, storeCoords.lat, storeCoords.lng]);

  const hasPinnedStoreCoords = storeCoords.lat !== null && storeCoords.lng !== null;
  const updatedTimeLabel = lastUpdated
    ? lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "—";

  const onlineDriversCount = drivers.filter((d) => d.is_online !== false).length;
  const liveGpsDriversCount = drivers.filter((d) => d.lat !== null && d.lng !== null).length;

  return (
    <div className="space-y-4 pb-8">
      {/* Top Status & Filter Bar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-2xs">
              <MapPin size={17} />
            </div>
            <div>
              <h1 className="text-[18px] font-semibold tracking-tight text-ink leading-tight">
                {activeOrders.length} active delivery {activeOrders.length === 1 ? "order" : "orders"}
              </h1>
              <p className="text-[12px] text-muted">
                Live storefront dispatch, rider GPS telemetry, and order handover status
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
            <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
            Live · updated {updatedTimeLabel}
          </span>
        </div>

        {/* Unified Status Breakdown Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            {
              key: "active" as const,
              label: `All Active · ${statusCounts.active}`,
              activeCls: "border-slate-800 bg-slate-900 text-white dark:border-slate-300 dark:bg-slate-100 dark:text-slate-900",
              idleCls: "border-line bg-surface text-ink hover:bg-surface-muted",
            },
            {
              key: "ready" as const,
              label: `Ready for Dispatch · ${statusCounts.ready}`,
              activeCls: "border-emerald-500 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200",
              idleCls: "border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300",
            },
            {
              key: "assigned" as const,
              label: `Partner Assigned · ${statusCounts.assigned}`,
              activeCls: "border-indigo-500 bg-indigo-100 text-indigo-900 dark:border-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-200",
              idleCls: "border-indigo-200 bg-indigo-50/70 text-indigo-800 hover:bg-indigo-100/70 dark:border-indigo-900/60 dark:bg-indigo-950/30 dark:text-indigo-300",
            },
            {
              key: "out_for_delivery" as const,
              label: `Out for Delivery · ${statusCounts.out_for_delivery}`,
              activeCls: "border-sky-500 bg-sky-100 text-sky-900 dark:border-sky-700 dark:bg-sky-950/70 dark:text-sky-200",
              idleCls: "border-sky-200 bg-sky-50/70 text-sky-800 hover:bg-sky-100/70 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-300",
            },
            {
              key: "arrived" as const,
              label: `Arrived · ${statusCounts.arrived}`,
              activeCls: "border-teal-500 bg-teal-100 text-teal-900 dark:border-teal-700 dark:bg-teal-950/70 dark:text-teal-200",
              idleCls: "border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100/70 dark:border-teal-900/60 dark:bg-teal-950/30 dark:text-teal-300",
            },
            {
              key: "delivered" as const,
              label: `Delivered · ${statusCounts.delivered}`,
              activeCls: "border-emerald-500 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200",
              idleCls: "border-line bg-surface text-muted hover:bg-surface-muted hover:text-ink",
            },
            {
              key: "failed" as const,
              label: `Failed · ${statusCounts.failed}`,
              activeCls: "border-rose-500 bg-rose-100 text-rose-900 dark:border-rose-700 dark:bg-rose-950/70 dark:text-rose-200",
              idleCls: "border-rose-200 bg-rose-50/70 text-rose-800 hover:bg-rose-100/70 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300",
            },
          ].map((pill) => {
            const active = statusFilter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setStatusFilter(pill.key)}
                className={`inline-flex h-8 items-center rounded-xl border px-3 text-[12px] font-semibold transition cursor-pointer ${
                  active ? pill.activeCls : pill.idleCls
                }`}
              >
                {pill.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => void loadDeliveryMapData(true)}
            disabled={refreshing}
            title="Refresh live delivery orders and rider GPS"
            className="inline-flex size-8 items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {/* Live Delivery Fleet Strip: Vehicle Type, Vehicle Number & Live GPS Indicator */}
      <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users size={15} className="text-muted" />
            <h2 className="text-[13px] font-semibold text-ink">
              Delivery Partners ({drivers.length})
            </h2>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              {onlineDriversCount} online
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
              <LocateFixed size={11} />
              {liveGpsDriversCount} GPS live
            </span>
          </div>
          <Link
            href="/driver-app"
            target="_blank"
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline"
          >
            <span>Open Driver PWA</span>
            <ExternalLink size={12} />
          </Link>
        </div>

        {drivers.length === 0 ? (
          <p className="text-[12px] text-muted">
            No active delivery partners registered yet. Add riders in Online Store Settings → Delivery Drivers.
          </p>
        ) : (
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {drivers.map((driver) => {
              const gps = gpsFreshness(driver.lat, driver.lng, driver.location_updated_at);
              const isFocused = focusedDriverId === driver.id;
              const isOnline = driver.is_online !== false;
              return (
                <button
                  key={driver.id}
                  type="button"
                  onClick={() => {
                    if (driver.lat !== null && driver.lng !== null) {
                      setFocusedDriverId((prev) => (prev === driver.id ? null : driver.id));
                    } else {
                      notify.info(`${driver.name} has not reported a live GPS fix yet.`);
                    }
                  }}
                  className={`flex min-w-[235px] shrink-0 flex-col gap-1.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                    isFocused
                      ? "border-accent bg-accent-soft/30 ring-1 ring-accent/35"
                      : "border-line bg-surface-muted/30 hover:bg-surface-muted/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`size-2 shrink-0 rounded-full ${
                          isOnline ? "bg-emerald-500" : "bg-slate-400"
                        }`}
                        title={isOnline ? "Online" : "Offline"}
                      />
                      <span className="truncate text-[13px] font-semibold text-ink">
                        {driver.name}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        isOnline
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {isOnline ? "Online" : "Offline"}
                    </span>
                  </div>

                  {/* Vehicle Type & Vehicle Number */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
                    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 font-medium text-ink">
                      <VehicleIcon vehicleType={driver.vehicle_type} size={11} />
                      <span>{driver.vehicle_type}</span>
                    </span>
                    {driver.vehicle_number ? (
                      <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                        {driver.vehicle_number}
                      </span>
                    ) : (
                      <span className="text-[10.5px] text-faint">No plate #</span>
                    )}
                  </div>

                  {/* Live GPS Indicator & Active Load */}
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        gps.state === "live"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : gps.state === "stale"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-faint"
                      }`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          gps.state === "live"
                            ? "bg-emerald-500 animate-pulse"
                            : gps.state === "stale"
                            ? "bg-amber-500"
                            : "bg-slate-300"
                        }`}
                      />
                      <LocateFixed size={11} />
                      <span>{gps.label}</span>
                    </span>
                    <span className="text-muted tabular-nums">
                      {driver.active_orders_count} active
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Warning Banner if Store Coordinates Missing */}
      {!loading && !hasPinnedStoreCoords ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-[13px] text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangle size={16} className="shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {Math.max(1, branches.length)} branch(es) have no map coordinates pinned yet. Set store coordinates in Online Store Contact settings to anchor delivery routes.
            </span>
          </div>
          <Link
            href="/online-store/settings?tab=contact"
            className="shrink-0 text-[12.5px] font-semibold text-amber-900 hover:underline dark:text-amber-200"
          >
            Set store coordinates →
          </Link>
        </div>
      ) : null}

      {/* Two-Column Workspace */}
      <div
        className={
          fullscreen
            ? "fixed inset-4 z-50 grid gap-4 rounded-2xl border border-line bg-surface p-4 shadow-2xl lg:grid-cols-[minmax(0,1fr)_410px]"
            : "grid gap-4 lg:grid-cols-[minmax(0,1fr)_410px] items-stretch"
        }
      >
        {/* Left: Interactive Live Map */}
        <div className="relative min-h-[540px] overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          {/* Map Top-Left Floating Order Pin Pills */}
          {filteredOrders.length > 0 ? (
            <div className="pointer-events-none absolute top-3 left-3 right-14 z-10 flex flex-wrap gap-1.5">
              {filteredOrders.slice(0, 8).map((ord) => {
                const isSel = selectedOrder?.id === ord.id && !focusedDriverId;
                return (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => {
                      setFocusedDriverId(null);
                      setSelectedOrderId(ord.id);
                    }}
                    className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold shadow-sm transition cursor-pointer ${
                      isSel
                        ? "border-accent bg-ink text-white dark:bg-accent dark:text-accent-ink"
                        : "border-white/80 bg-amber-600 text-white hover:bg-amber-700"
                    }`}
                  >
                    <MapPin size={11} />
                    <span>{shortPinLabel(ord)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Map Top-Right Fullscreen Button */}
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            title={fullscreen ? "Exit fullscreen" : "Expand map"}
            className="absolute top-3 right-3 z-10 flex size-10 items-center justify-center rounded-xl border border-line bg-surface/95 text-ink shadow-md transition hover:bg-surface-muted cursor-pointer"
          >
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>

          {mapsSdkReady ? (
            <div ref={mapContainerRef} className="h-full min-h-[540px] w-full" />
          ) : (
            <div className="flex h-full min-h-[540px] w-full flex-col items-center justify-center bg-surface-muted/60 px-6 text-center text-muted">
              <MapPin size={28} className="text-muted/50" />
              <p className="mt-2.5 text-[14px] font-semibold text-ink">
                {mapsApiKey ? "Loading Google Maps..." : "Delivery map unavailable"}
              </p>
              <p className="mt-1 max-w-sm text-[12px] text-muted">
                {mapsApiKey
                  ? "Initializing interactive delivery map."
                  : "Configure a Google Maps API key in Super Admin to view live delivery maps."}
              </p>
            </div>
          )}
        </div>

        {/* Right: Deliveries Dispatch Sidebar Panel */}
        <div className="flex max-h-[680px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
            <div className="flex items-center gap-2">
              <UserCheck size={16} className="text-muted" />
              <h2 className="text-[14px] font-semibold text-ink">
                {statusFilter === "delivered"
                  ? "Delivered orders"
                  : statusFilter === "failed"
                  ? "Failed deliveries"
                  : "Delivery dispatch queue"}
              </h2>
            </div>
            <span className="rounded-lg bg-surface-muted px-2 py-0.5 text-[12px] font-semibold text-muted tabular-nums">
              {filteredOrders.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-line">
            {loading && allOrders.length === 0 ? (
              <div className="flex items-center justify-center py-16 text-[13px] text-muted">
                Loading active online delivery orders...
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-muted">
                  <MapPin size={22} />
                </div>
                <p className="mt-3 text-[14px] font-semibold text-ink">
                  No delivery orders in this view
                </p>
                <p className="mt-1 text-[12.5px] text-muted">
                  Online storefront delivery orders appear here and pin automatically on the live map.
                </p>
              </div>
            ) : (
              filteredOrders.map((order) => {
                const isSelected = selectedOrder?.id === order.id;
                const badge = statusPillInfo(order);
                const unconfirmed = isOrderUnconfirmed(order);
                const delivered = isOrderDelivered(order);
                const failed = isOrderFailed(order);
                const isCod = (order.payment_method || "").toLowerCase() === "cod";
                const fullAddress =
                  [order.address, order.city, order.pincode].filter(Boolean).join(", ") ||
                  "Delivery address pending";
                const navHref = destinationMapsUrl(order, storeCoords.lat, storeCoords.lng);

                const assignedDriver = order.delivery_staff_id
                  ? driversById.get(order.delivery_staff_id) ?? null
                  : null;
                const riderVehicleType =
                  assignedDriver?.vehicle_type ||
                  order.delivery_staff_vehicle_type ||
                  order.driver_vehicle_type ||
                  order.delivery_staff_vehicle ||
                  null;
                const riderVehicleNumber =
                  assignedDriver?.vehicle_number ||
                  order.delivery_staff_vehicle_number ||
                  order.driver_vehicle_number ||
                  null;
                const riderLat = assignedDriver?.lat ?? parseCoord(order.driver_lat);
                const riderLng = assignedDriver?.lng ?? parseCoord(order.driver_lng);
                const riderGps = gpsFreshness(
                  riderLat,
                  riderLng,
                  assignedDriver?.location_updated_at ?? order.driver_location_updated_at ?? null,
                );
                const draftRiderId =
                  riderDraftByOrder[order.id] ?? order.delivery_staff_id ?? "";

                return (
                  <div
                    key={order.id}
                    onClick={() => {
                      setFocusedDriverId(null);
                      setSelectedOrderId(order.id);
                    }}
                    className={`cursor-pointer p-4 transition ${
                      isSelected
                        ? "bg-accent-soft/25 ring-1 ring-inset ring-accent/35"
                        : "hover:bg-surface-muted/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[13.5px] font-semibold text-ink truncate">
                          #{order.number}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            isCod
                              ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
                          }`}
                        >
                          <Wallet size={9} />
                          {isCod ? "COD" : "Prepaid"}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[14px] font-semibold text-ink tabular-nums">
                        {formatInr(order.total_paise)}
                      </span>
                    </div>

                    <div className="mt-1.5 text-[13px] font-medium text-ink">{order.customer_name}</div>
                    <div className="mt-0.5 text-[12px] leading-relaxed text-muted line-clamp-2">
                      {fullAddress}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px] text-muted">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} className="text-faint" />
                        {relativeMinutesLabel(order.created_at)}
                      </span>
                      {order.store_name ? (
                        <span className="inline-flex items-center gap-1 truncate max-w-[150px]">
                          <Store size={12} className="text-faint" />
                          {order.store_name}
                        </span>
                      ) : null}
                    </div>

                    {/* Assigned Driver Vehicle & Live GPS Telemetry */}
                    {order.delivery_staff_name ? (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/40 px-2.5 py-2 text-[11.5px]">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-ink truncate">
                            {order.delivery_staff_name}
                          </span>
                          {riderVehicleType ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                              <VehicleIcon vehicleType={riderVehicleType} size={10} />
                              <span>{riderVehicleType}</span>
                            </span>
                          ) : null}
                          {riderVehicleNumber ? (
                            <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                              {riderVehicleNumber}
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold ${
                            riderGps.state === "live"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : riderGps.state === "stale"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-faint"
                          }`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              riderGps.state === "live"
                                ? "bg-emerald-500 animate-pulse"
                                : riderGps.state === "stale"
                                ? "bg-amber-500"
                                : "bg-slate-300"
                            }`}
                          />
                          {riderGps.label}
                        </span>
                      </div>
                    ) : null}

                    {/* Rider Assignment Guard / Dispatch Selector */}
                    {!delivered ? (
                      <div
                        className="mt-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {unconfirmed ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 dark:border-amber-900/60 dark:bg-amber-950/35">
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-amber-800 dark:text-amber-200">
                              <Lock size={12} />
                              Confirm order first
                            </span>
                            <Link
                              href={`/orders/${encodeURIComponent(order.id)}`}
                              className="text-[11.5px] font-semibold text-amber-900 underline-offset-2 hover:underline dark:text-amber-200"
                            >
                              Open order →
                            </Link>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={draftRiderId}
                              onChange={(e) =>
                                setRiderDraftByOrder((prev) => ({
                                  ...prev,
                                  [order.id]: e.target.value,
                                }))
                              }
                              aria-label={`Assign delivery partner for order ${order.number}`}
                              className="h-8 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink outline-none focus:border-accent"
                            >
                              <option value="">
                                {drivers.length > 0
                                  ? "Select delivery partner..."
                                  : "No delivery partners available"}
                              </option>
                              {drivers.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name} · {d.vehicle_type}
                                  {d.vehicle_number ? ` (${d.vehicle_number})` : ""}
                                  {d.is_online === false ? " [Offline]" : ""}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={
                                assigningOrderId === order.id ||
                                !draftRiderId ||
                                (draftRiderId === order.delivery_staff_id && !failed)
                              }
                              onClick={() => void handleAssignRider(order)}
                              className="inline-flex h-8 shrink-0 items-center rounded-xl bg-accent px-3 text-[11.5px] font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-45 cursor-pointer"
                            >
                              {assigningOrderId === order.id
                                ? "Saving..."
                                : order.delivery_staff_id
                                ? "Reassign"
                                : "Assign"}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : null}

                    <div
                      className="mt-3 flex flex-wrap items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <a
                        href={navHref}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                      >
                        <Navigation size={12} className="text-muted" />
                        Directions
                      </a>

                      {order.customer_phone ? (
                        <a
                          href={`tel:${order.customer_phone}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                        >
                          <Phone size={12} className="text-muted" />
                          Call
                        </a>
                      ) : (
                        <span className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface-muted/40 px-3 text-[12px] font-medium text-faint">
                          <Phone size={12} />
                          No phone
                        </span>
                      )}

                      <Link
                        href={`/orders/${encodeURIComponent(order.id)}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                      >
                        <ExternalLink size={12} className="text-muted" />
                        View
                      </Link>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

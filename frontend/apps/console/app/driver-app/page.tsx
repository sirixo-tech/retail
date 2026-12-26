"use client";

import { formatInr } from "@selfx/types";
import { notify } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  BellOff,
  BellRing,
  Bike,
  Car,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Home,
  KeyRound,
  LocateFixed,
  LogOut,
  MapPin,
  MessageSquare,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Truck,
  User,
  Volume2,
  VolumeX,
  Wallet,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PortalOtpLoginBox } from "../components/portal-otp-login-box";
import { useSmartPoll } from "../lib/use-smart-poll";

const DRIVER_VEHICLE_TYPES = [
  "Motorcycle",
  "Scooter",
  "EV Scooter",
  "Bicycle",
  "Delivery Van",
  "Car",
] as const;

/* -------------------------------------------------------------------------- */
/*                                 API CLIENT                                 */
/* -------------------------------------------------------------------------- */

const TOKEN_STORAGE_KEY = "selfx_driver_pwa_token";

class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

let memoryDriverToken = "";

function storedDriverToken(): string {
  if (memoryDriverToken) return memoryDriverToken;
  if (typeof window === "undefined") return "";
  try {
    const sessionTok = window.sessionStorage.getItem(TOKEN_STORAGE_KEY) || "";
    if (sessionTok) {
      memoryDriverToken = sessionTok;
      return sessionTok;
    }
    // Migrate and scrub any legacy plaintext token from localStorage
    const legacyTok = window.localStorage.getItem(TOKEN_STORAGE_KEY) || "";
    if (legacyTok) {
      memoryDriverToken = legacyTok;
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, legacyTok);
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      return legacyTok;
    }
  } catch {
    // ignore storage access errors
  }
  return "";
}

function saveDriverToken(tok: string): void {
  memoryDriverToken = tok;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    if (tok) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, tok);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
}

async function apiRequest<T>(
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: unknown,
  tokenOverride?: string,
): Promise<T> {
  const token = tokenOverride !== undefined ? tokenOverride : storedDriverToken();
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (method !== "GET") {
    headers["X-XSRF-TOKEN"] = xsrfToken();
  }
  if (token) {
    headers["X-Driver-Token"] = token;
  }

  const res = await fetch(url, {
    method,
    credentials: "include",
    headers,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(body?.message || body?.error?.message || "Request failed.", res.status);
  }
  return body as T;
}

/* -------------------------------------------------------------------------- */
/*                                    TYPES                                   */
/* -------------------------------------------------------------------------- */

type OrderLine = {
  name: string;
  qty: number;
  unit_price_paise: number;
  total_paise: number;
};

type DriverOrder = {
  id: string;
  number: string;
  status: string;
  delivery_status: string;
  fulfillment: string;
  delivery_staff_id: string | null;
  delivery_staff_name: string | null;
  customer_name: string;
  customer_phone: string;
  masked_calling_enabled?: boolean;
  can_call_customer?: boolean;
  address: string;
  city: string;
  pincode: string;
  landmark: string | null;
  order_notes: string;
  has_coordinates: boolean;
  latitude: number | null;
  longitude: number | null;
  live_location_url: string;
  store_name: string;
  store_address: string;
  store_lat: number;
  store_lng: number;
  store_has_coordinates: boolean;
  total_paise: number;
  gift_card_discount_paise?: number;
  cod_due_paise?: number;
  delivery_fee_paise: number;
  earning_paise: number;
  payment_method: string;
  payment_status: string;
  distance_km: number | null;
  eta_minutes: number | null;
  deliver_by_time: string;
  verification_otp: string;
  items_count: number;
  lines: OrderLine[];
  created_at: string;
  updated_at: string;
};

type DriverProfile = {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  email: string;
  vehicle: string;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  license_number?: string | null;
  is_online?: boolean;
  driver_lat?: number | null;
  driver_lng?: number | null;
  last_lat?: number | null;
  last_lng?: number | null;
  last_location_at?: string | null;
  share_phone: boolean;
  notify_new_order: boolean;
  notify_chat: boolean;
  note: string;
  store_name: string;
  store_address: string;
  store_city: string;
  store_lat: number;
  store_lng: number;
  store_has_coordinates: boolean;
};

type AvailableDriver = {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  email: string;
  vehicle: string;
  pin_hint: string | null;
  active_orders_count: number;
  delivered_count: number;
};

type DriverStatistics = {
  avg_eta_minutes: number;
  total_deliveries: number;
  delivered_today_count: number;
  assigned_count: number;
  on_road_count: number;
  delivered_order_value_paise: number;
  delivery_fees_paise: number;
  earnings_paise: number;
  active_days: number;
  total_distance_km: number;
  cod_cash_in_hand_paise: number;
  cod_orders_count: number;
  prepaid_orders_count: number;
  weekly_bars: Array<{
    day: string;
    date: string;
    deliveries: number;
    order_value_paise?: number;
    earnings_paise: number;
  }>;
};

type FeedResponse = {
  authenticated: boolean;
  driver: DriverProfile | null;
  available_drivers: AvailableDriver[];
  incoming_offers: DriverOrder[];
  active_orders: DriverOrder[];
  completed_orders: DriverOrder[];
  statistics: DriverStatistics | null;
};

type ChatMessage = {
  id: string;
  sender: string;
  sender_name: string;
  body: string;
  created_at: string;
};

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/* -------------------------------------------------------------------------- */
/*                       AUDIO & OS NOTIFICATION ENGINE                       */
/* -------------------------------------------------------------------------- */

function computeDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadius = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(0.2, Math.round(earthRadius * c * 1.25 * 10) / 10);
}

function playIncomingOrderChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [587.33, 739.99, 880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.36);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.38);
    });

    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate([220, 100, 260]);
    }
  } catch {
    // Browser autoplay policies may block audio before interaction
  }
}

const DELIVERY_FAILURE_REASONS = [
  {
    value: "Customer unreachable",
    label: "Customer unreachable",
    desc: "Customer did not answer phone calls or doorstep bell",
  },
  {
    value: "Wrong address",
    label: "Wrong address",
    desc: "Address or map pin is incomplete, invalid, or unreachable",
  },
  {
    value: "Customer refused",
    label: "Customer refused",
    desc: "Customer declined to accept or pay for the delivery",
  },
] as const;

const GPS_LOCATION_THROTTLE_MS = 15_000;

function normalizeVehicleType(raw?: string | null): string {
  const val = (raw || "").trim();
  if (!val) return "Motorcycle";
  const exact = DRIVER_VEHICLE_TYPES.find((v) => v.toLowerCase() === val.toLowerCase());
  if (exact) return exact;
  const lower = val.toLowerCase();
  if (lower.includes("ev") || lower.includes("electric")) return "EV Scooter";
  if (lower.includes("bicycle") || lower.includes("cycle")) return "Bicycle";
  if (lower.includes("van") || lower.includes("truck") || lower.includes("cargo")) return "Delivery Van";
  if (lower.includes("car") || lower.includes("sedan")) return "Car";
  if (lower.includes("scooter") || lower.includes("moped")) return "Scooter";
  return "Motorcycle";
}

function isCodOrder(order: Pick<DriverOrder, "payment_method">): boolean {
  const method = (order.payment_method || "").trim().toLowerCase();
  return method === "cod" || method === "pay_at_store";
}

function getCodCollectPaise(
  order: Pick<DriverOrder, "cod_due_paise" | "total_paise">,
): number {
  return order.cod_due_paise ?? order.total_paise;
}

type DeliveryStage =
  | "unassigned"
  | "assigned"
  | "out_for_delivery"
  | "arrived"
  | "delivered"
  | "failed";

function getDeliveryStage(order: Pick<DriverOrder, "status" | "delivery_status">): DeliveryStage {
  const ds = (order.delivery_status || "").toLowerCase();
  const st = (order.status || "").toLowerCase();
  if (ds === "failed" || st === "failed") return "failed";
  if (ds === "delivered" || st === "delivered") return "delivered";
  if (ds === "arrived" || st === "arrived") return "arrived";
  if (ds === "out_for_delivery" || st === "out_for_delivery") return "out_for_delivery";
  if (ds === "assigned" || st === "partner_assigned") return "assigned";
  return "unassigned";
}

function formatDeliveryStageLabel(stage: DeliveryStage): string {
  switch (stage) {
    case "assigned":
      return "Partner Assigned";
    case "out_for_delivery":
      return "Out for Delivery";
    case "arrived":
      return "Arrived";
    case "delivered":
      return "Delivered";
    case "failed":
      return "Failed";
    default:
      return "Ready for Dispatch";
  }
}

async function dispatchBrowserOrderNotification(order: DriverOrder) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;

  const paymentLabel = isCodOrder(order)
    ? `Collect COD ${formatInr(getCodCollectPaise(order))}`
    : `Prepaid ${formatInr(order.total_paise)}`;
  const title = `New Delivery Order #${order.number}`;
  const body = `${paymentLabel} • Pickup: ${order.store_name} → Drop: ${
    order.customer_name
  } (${[order.address, order.city].filter(Boolean).join(", ") || "See route in Driver App"})`;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/driver-app");
      if (reg) {
        await reg.showNotification(title, {
          body,
          icon: "/logo.png",
          badge: "/favicon.png",
          tag: `driver-offer-${order.id}`,
          data: { url: "/driver-app", orderId: order.id },
        });
        return;
      }
    }
    const notif = new Notification(title, {
      body,
      icon: "/logo.png",
      tag: `driver-offer-${order.id}`,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
    };
  } catch {
    // Ignore restricted environments
  }
}

/* -------------------------------------------------------------------------- */
/*                       REAL GOOGLE MAPS ROUTE CANVAS                        */
/* -------------------------------------------------------------------------- */

type DriverRouteMapProps = {
  order: DriverOrder | null;
  storeName: string;
  storeAddress: string;
  storeLat: number;
  storeLng: number;
  storeHasCoords: boolean;
  driverGps: { lat: number; lng: number } | null;
  gpsActive: boolean;
  onToggleGps: () => void;
  googleMapsApiKey: string | null;
  voiceMuted: boolean;
  onToggleVoice: () => void;
};

const DRIVER_ROUTE_RECALC_MIN_METERS = 100;
const DRIVER_ROUTE_RECALC_MIN_MS = 60_000;
const DRIVER_PAN_MIN_METERS = 5;

function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      sinLng *
      sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function DriverRouteMapCanvas({
  order,
  storeName,
  storeAddress,
  storeLat,
  storeLng,
  storeHasCoords,
  driverGps,
  gpsActive,
  onToggleGps,
  googleMapsApiKey,
  voiceMuted,
  onToggleVoice,
}: DriverRouteMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const [mapsSdkReady, setMapsSdkReady] = useState(false);

  // Persistent Google Maps instance & overlays (created ONCE per SDK mount, reused across GPS ticks)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mapRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const customerMarkerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const storeMarkerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const driverMarkerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const directionsServiceRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const directionsRendererRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fallbackPolylineRef = useRef<any>(null);
  const lastFittedOrderIdRef = useRef<string | null>(null);
  const fittedWithDriverGpsOrderIdRef = useRef<string | null>(null);
  const lastDriverPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastRouteCalcRef = useRef<{
    orderId: string | null;
    origin: { lat: number; lng: number };
    dest: { lat: number; lng: number };
    timestamp: number;
  } | null>(null);
  const routeReqSeqRef = useRef(0);

  const hasCustomerCoords = Boolean(
    order?.has_coordinates && order.latitude !== null && order.longitude !== null,
  );
  const orderId = order?.id ?? null;
  const orderCustomerName = order?.customer_name || "Customer Drop-off";
  const custLat = order?.latitude ?? null;
  const custLng = order?.longitude ?? null;
  const driverGpsLat = driverGps?.lat ?? null;
  const driverGpsLng = driverGps?.lng ?? null;
  const originLat = driverGpsLat !== null ? driverGpsLat : storeHasCoords ? storeLat : null;
  const originLng = driverGpsLng !== null ? driverGpsLng : storeHasCoords ? storeLng : null;

  const latestCoordsRef = useRef({
    custLat,
    custLng,
    originLat,
    originLng,
    storeLat,
    storeLng,
    orderId,
  });
  useEffect(() => {
    latestCoordsRef.current = {
      custLat,
      custLng,
      originLat,
      originLng,
      storeLat,
      storeLng,
      orderId,
    };
  }, [custLat, custLng, originLat, originLng, storeLat, storeLng, orderId]);

  useEffect(() => {
    if (!googleMapsApiKey || typeof window === "undefined") return;
    const win = window as unknown as { google?: { maps?: unknown } };
    if (win.google?.maps) {
      setMapsSdkReady(true);
      return;
    }
    const existingScript = document.getElementById("selfx-driver-gmaps-sdk") as HTMLScriptElement | null;
    if (existingScript) {
      const onLoad = () => setMapsSdkReady(true);
      existingScript.addEventListener("load", onLoad);
      return () => existingScript.removeEventListener("load", onLoad);
    }
    const script = document.createElement("script");
    script.id = "selfx-driver-gmaps-sdk";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      googleMapsApiKey,
    )}&libraries=geometry`;
    script.async = true;
    script.defer = true;
    script.onload = () => setMapsSdkReady(true);
    document.head.appendChild(script);
  }, [googleMapsApiKey]);

  const canRenderSdkRoute = Boolean(
    mapsSdkReady &&
      order &&
      hasCustomerCoords &&
      custLat !== null &&
      custLng !== null,
  );

  // 1. Instantiate google.maps.Map & Directions helpers ONCE per SDK container mount
  useEffect(() => {
    if (!canRenderSdkRoute || !mapContainerRef.current || typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gmaps = (window as any).google?.maps;
    if (!gmaps) return;

    const { custLat: initLat, custLng: initLng, storeLat: sLat, storeLng: sLng } =
      latestCoordsRef.current;
    const initialCenter = {
      lat: initLat ?? sLat,
      lng: initLng ?? sLng,
    };

    const map = new gmaps.Map(mapContainerRef.current, {
      center: initialCenter,
      zoom: 15,
      disableDefaultUI: false,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
    });
    mapRef.current = map;

    try {
      directionsServiceRef.current = new gmaps.DirectionsService();
      directionsRendererRef.current = new gmaps.DirectionsRenderer({
        map,
        suppressMarkers: true,
        polylineOptions: {
          strokeColor: "#1d4ed8",
          strokeOpacity: 0.9,
          strokeWeight: 5,
        },
      });
    } catch {
      directionsServiceRef.current = null;
      directionsRendererRef.current = null;
    }

    return () => {
      routeReqSeqRef.current += 1;
      customerMarkerRef.current?.setMap(null);
      customerMarkerRef.current = null;
      storeMarkerRef.current?.setMap(null);
      storeMarkerRef.current = null;
      driverMarkerRef.current?.setMap(null);
      driverMarkerRef.current = null;
      directionsRendererRef.current?.setMap(null);
      directionsRendererRef.current = null;
      directionsServiceRef.current = null;
      fallbackPolylineRef.current?.setMap(null);
      fallbackPolylineRef.current = null;
      mapRef.current = null;
      lastFittedOrderIdRef.current = null;
      fittedWithDriverGpsOrderIdRef.current = null;
      lastDriverPosRef.current = null;
      lastRouteCalcRef.current = null;
    };
  }, [canRenderSdkRoute]);

  // 2. Update static customer & store markers (and fit bounds once per order) without touching the Map instance
  useEffect(() => {
    if (!canRenderSdkRoute || !mapRef.current || typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gmaps = (window as any).google?.maps;
    if (!gmaps || custLat === null || custLng === null) return;

    const map = mapRef.current;
    const destLatLng = { lat: custLat, lng: custLng };

    if (customerMarkerRef.current) {
      customerMarkerRef.current.setPosition(destLatLng);
      customerMarkerRef.current.setTitle(orderCustomerName);
    } else {
      const customerSvg = encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="42" height="42" viewBox="0 0 42 42">
          <circle cx="21" cy="21" r="17" fill="#10b981" stroke="#ffffff" stroke-width="3"/>
          <path d="M21 13L13 20H16V28H26V20H29L21 13Z" fill="#ffffff"/>
        </svg>`,
      );
      customerMarkerRef.current = new gmaps.Marker({
        position: destLatLng,
        map,
        title: orderCustomerName,
        icon: {
          url: `data:image/svg+xml;charset=UTF-8,${customerSvg}`,
          scaledSize: new gmaps.Size(40, 40),
          anchor: new gmaps.Point(20, 20),
        },
        zIndex: 100,
      });
    }

    if (storeHasCoords) {
      const storePos = { lat: storeLat, lng: storeLng };
      if (storeMarkerRef.current) {
        storeMarkerRef.current.setPosition(storePos);
        storeMarkerRef.current.setTitle(storeName);
      } else {
        const storeSvg = encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="42" height="42" viewBox="0 0 42 42">
            <circle cx="21" cy="21" r="17" fill="#1d4ed8" stroke="#ffffff" stroke-width="3"/>
            <path d="M14 19V27H28V19M12 17L14 13H28L30 17H12Z" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>`,
        );
        storeMarkerRef.current = new gmaps.Marker({
          position: storePos,
          map,
          title: storeName,
          icon: {
            url: `data:image/svg+xml;charset=UTF-8,${storeSvg}`,
            scaledSize: new gmaps.Size(38, 38),
            anchor: new gmaps.Point(19, 19),
          },
        });
      }
    } else if (storeMarkerRef.current) {
      storeMarkerRef.current.setMap(null);
      storeMarkerRef.current = null;
    }

    if (lastFittedOrderIdRef.current !== orderId) {
      const { originLat: curOrigLat, originLng: curOrigLng } = latestCoordsRef.current;
      if (curOrigLat !== null && curOrigLng !== null) {
        const bounds = new gmaps.LatLngBounds();
        bounds.extend({ lat: curOrigLat, lng: curOrigLng });
        bounds.extend(destLatLng);
        map.fitBounds(bounds, { top: 80, right: 56, bottom: 56, left: 56 });
      } else {
        map.setCenter(destLatLng);
      }
      lastFittedOrderIdRef.current = orderId;
    }
  }, [
    canRenderSdkRoute,
    orderId,
    orderCustomerName,
    custLat,
    custLng,
    storeHasCoords,
    storeLat,
    storeLng,
    storeName,
  ]);

  // 3. Smoothly move the live driver GPS marker & pan on GPS ticks (never recreates Map)
  useEffect(() => {
    if (!canRenderSdkRoute || !mapRef.current || typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gmaps = (window as any).google?.maps;
    if (!gmaps) return;

    const map = mapRef.current;
    if (driverGpsLat === null || driverGpsLng === null) {
      if (driverMarkerRef.current) {
        driverMarkerRef.current.setMap(null);
        driverMarkerRef.current = null;
      }
      lastDriverPosRef.current = null;
      return;
    }

    const pos = { lat: driverGpsLat, lng: driverGpsLng };
    const prevPos = lastDriverPosRef.current;

    if (driverMarkerRef.current) {
      driverMarkerRef.current.setPosition(pos);
      if (prevPos && haversineMeters(prevPos, pos) >= DRIVER_PAN_MIN_METERS) {
        map.panTo(pos);
      }
    } else {
      const gpsSvg = encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 38 38">
          <circle cx="19" cy="19" r="14" fill="#0f172a" stroke="#38bdf8" stroke-width="3"/>
          <circle cx="19" cy="19" r="5" fill="#38bdf8"/>
        </svg>`,
      );
      driverMarkerRef.current = new gmaps.Marker({
        position: pos,
        map,
        title: "Your Live GPS",
        icon: {
          url: `data:image/svg+xml;charset=UTF-8,${gpsSvg}`,
          scaledSize: new gmaps.Size(34, 34),
          anchor: new gmaps.Point(17, 17),
        },
        zIndex: 999,
      });

      const { custLat: cLat, custLng: cLng, orderId: curOrderId } = latestCoordsRef.current;
      if (
        cLat !== null &&
        cLng !== null &&
        fittedWithDriverGpsOrderIdRef.current !== curOrderId
      ) {
        const bounds = new gmaps.LatLngBounds();
        bounds.extend(pos);
        bounds.extend({ lat: cLat, lng: cLng });
        map.fitBounds(bounds, { top: 80, right: 56, bottom: 56, left: 56 });
        fittedWithDriverGpsOrderIdRef.current = curOrderId;
        lastFittedOrderIdRef.current = curOrderId;
      }
    }

    lastDriverPosRef.current = pos;
  }, [canRenderSdkRoute, driverGpsLat, driverGpsLng]);

  // 4. Throttled Google Directions API routing (recalculates only on new order, >= 100 m movement, or >= 60 s)
  useEffect(() => {
    if (!canRenderSdkRoute || !mapRef.current || typeof window === "undefined") return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gmaps = (window as any).google?.maps;
    if (!gmaps || custLat === null || custLng === null) return;

    const map = mapRef.current;
    const destLatLng = { lat: custLat, lng: custLng };
    const startLatLng =
      originLat !== null && originLng !== null ? { lat: originLat, lng: originLng } : null;

    if (!startLatLng) {
      fallbackPolylineRef.current?.setMap(null);
      fallbackPolylineRef.current = null;
      return;
    }

    const now = Date.now();
    const last = lastRouteCalcRef.current;
    const shouldRecalculate =
      !last ||
      last.orderId !== orderId ||
      haversineMeters(last.dest, destLatLng) >= 25 ||
      haversineMeters(last.origin, startLatLng) >= DRIVER_ROUTE_RECALC_MIN_METERS ||
      now - last.timestamp >= DRIVER_ROUTE_RECALC_MIN_MS;

    if (!shouldRecalculate) return;

    lastRouteCalcRef.current = {
      orderId,
      origin: startLatLng,
      dest: destLatLng,
      timestamp: now,
    };

    const drawFallbackPolyline = () => {
      if (fallbackPolylineRef.current) {
        fallbackPolylineRef.current.setPath([startLatLng, destLatLng]);
        fallbackPolylineRef.current.setMap(map);
      } else {
        fallbackPolylineRef.current = new gmaps.Polyline({
          path: [startLatLng, destLatLng],
          geodesic: true,
          strokeColor: "#1d4ed8",
          strokeOpacity: 0.85,
          strokeWeight: 5,
          map,
        });
      }
    };

    const directionsService = directionsServiceRef.current;
    const directionsRenderer = directionsRendererRef.current;
    if (!directionsService || !directionsRenderer) {
      drawFallbackPolyline();
      return;
    }

    const reqId = ++routeReqSeqRef.current;
    try {
      directionsService.route(
        {
          origin: startLatLng,
          destination: destLatLng,
          travelMode: gmaps.TravelMode.DRIVING,
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (result: any, status: string) => {
          if (reqId !== routeReqSeqRef.current || !mapRef.current) return;
          if (status === "OK" && result) {
            if (fallbackPolylineRef.current) {
              fallbackPolylineRef.current.setMap(null);
              fallbackPolylineRef.current = null;
            }
            directionsRenderer.setDirections(result);
          } else {
            drawFallbackPolyline();
          }
        },
      );
    } catch {
      drawFallbackPolyline();
    }
  }, [canRenderSdkRoute, orderId, custLat, custLng, originLat, originLng]);

  const fullCustomerAddress = useMemo(() => {
    if (!order) return storeAddress;
    return [order.address, order.city, order.pincode].filter(Boolean).join(", ");
  }, [order, storeAddress]);

  const googleMapsNavUrl = useMemo(() => {
    if (!order) {
      return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        storeHasCoords ? `${storeLat},${storeLng}` : storeAddress || storeName,
      )}`;
    }
    if (order.live_location_url && !driverGps) {
      return order.live_location_url;
    }
    const dest =
      hasCustomerCoords && custLat !== null && custLng !== null
        ? `${custLat},${custLng}`
        : encodeURIComponent(fullCustomerAddress || "Customer Location");
    const orig =
      originLat !== null && originLng !== null ? `&origin=${originLat},${originLng}` : "";
    return `https://www.google.com/maps/dir/?api=1${orig}&destination=${dest}&travelmode=driving`;
  }, [
    order,
    driverGps,
    hasCustomerCoords,
    custLat,
    custLng,
    fullCustomerAddress,
    originLat,
    originLng,
    storeHasCoords,
    storeLat,
    storeLng,
    storeAddress,
    storeName,
  ]);

  const embedQuery = useMemo(() => {
    if (order) {
      if (hasCustomerCoords && custLat !== null && custLng !== null) {
        return `${custLat},${custLng}`;
      }
      if (fullCustomerAddress) return fullCustomerAddress;
    }
    if (storeHasCoords) return `${storeLat},${storeLng}`;
    return storeAddress || storeName || "India";
  }, [order, hasCustomerCoords, custLat, custLng, fullCustomerAddress, storeHasCoords, storeLat, storeLng, storeAddress, storeName]);

  const liveDistanceKm = useMemo(() => {
    if (!order) return null;
    if (driverGps && hasCustomerCoords && custLat !== null && custLng !== null) {
      return computeDistanceKm(driverGps.lat, driverGps.lng, custLat, custLng);
    }
    return order.distance_km;
  }, [order, driverGps, hasCustomerCoords, custLat, custLng]);

  return (
    <div className="relative h-full min-h-[420px] w-full overflow-hidden rounded-[24px] border border-slate-200/90 bg-slate-100 select-none shadow-sm">
      {/* Top Route Header Pill */}
      {order ? (
        <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 sm:top-4 sm:left-4 sm:right-4">
          <div className="pointer-events-auto flex w-full max-w-lg items-center gap-3 rounded-2xl border border-white/10 bg-[#090b10]/95 px-3.5 py-3 text-white shadow-xl backdrop-blur-md">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/10">
              <Navigation size={18} className="text-blue-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                  #{order.number}
                </span>
                {gpsActive ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    GPS Live
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[15px] font-semibold leading-tight text-white">
                {liveDistanceKm !== null ? `${liveDistanceKm} km away` : "Address Route"}
              </p>
              <p className="mt-0.5 truncate text-[12px] text-slate-300">
                {order.landmark ? `Near ${order.landmark}` : fullCustomerAddress || "Customer Drop-off"}
              </p>
            </div>
            <a
              href={googleMapsNavUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#2563eb] px-3.5 text-[12px] font-semibold text-white shadow-xs transition hover:bg-blue-500"
            >
              <span>Navigate</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      ) : (
        <div className="pointer-events-none absolute top-4 left-4 right-4 z-20 flex justify-center">
          <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-[#090b10]/90 px-4 py-2 text-[12px] font-semibold text-white shadow-lg backdrop-blur-md">
            <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Standby at {storeName}</span>
          </div>
        </div>
      )}

      {/* Floating Right Controls (GPS + Audio Chime + Open Maps) */}
      <div className="absolute right-3 bottom-3 z-20 flex flex-row gap-2 sm:right-4 sm:bottom-auto sm:top-24 sm:flex-col">
        <button
          type="button"
          onClick={onToggleGps}
          title={gpsActive ? "Disable Live GPS Tracking" : "Enable Live GPS Location"}
          className={`flex size-10 items-center justify-center rounded-full border shadow-md backdrop-blur transition cursor-pointer ${
            gpsActive
              ? "border-blue-500 bg-[#2563eb] text-white"
              : "border-slate-200/80 bg-white/95 text-slate-800 hover:bg-white"
          }`}
        >
          <LocateFixed size={17} />
        </button>

        <button
          type="button"
          onClick={onToggleVoice}
          title={voiceMuted ? "Unmute Audio Alerts" : "Mute Audio Alerts"}
          className="flex size-10 items-center justify-center rounded-full border border-slate-200/80 bg-white/95 text-slate-800 shadow-md backdrop-blur transition hover:bg-white cursor-pointer"
        >
          {voiceMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>

        <a
          href={googleMapsNavUrl}
          target="_blank"
          rel="noreferrer"
          title="Open Route in Google Maps"
          className="flex size-10 items-center justify-center rounded-full border border-slate-200/80 bg-white/95 text-[#2563eb] shadow-md backdrop-blur transition hover:bg-white"
        >
          <Compass size={17} />
        </a>
      </div>

      {/* Real Google Maps SDK (requires Super Admin Google Maps API key) */}
      {canRenderSdkRoute ? (
        <div ref={mapContainerRef} className="h-full min-h-[420px] w-full" />
      ) : (
        <div className="flex h-full min-h-[420px] w-full flex-col items-center justify-center bg-slate-50 px-6 text-center text-slate-500">
          <MapPin size={26} className="text-slate-300" />
          <p className="mt-2 text-[13.5px] font-semibold text-slate-700">
            {googleMapsApiKey ? "Loading Google Maps..." : "Route map unavailable"}
          </p>
          <p className="mt-1 max-w-xs text-[12px] text-slate-500">
            {googleMapsApiKey
              ? "Waiting for route coordinates or Google Maps SDK."
              : "Google Maps API key is not configured by Super Admin. Use the navigation button to open turn-by-turn directions."}
          </p>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           VEHICLE ICON HELPER                              */
/* -------------------------------------------------------------------------- */

function VehicleBadgeIcon({ vehicle, size = 14 }: { vehicle?: string; size?: number }) {
  const v = (vehicle || "").toLowerCase();
  if (v.includes("van") || v.includes("truck")) return <Truck size={size} />;
  if (v.includes("car") || v.includes("sedan")) return <Car size={size} />;
  if (v.includes("ev") || v.includes("electric")) return <Zap size={size} />;
  return <Bike size={size} />;
}

/* -------------------------------------------------------------------------- */
/*                            DRIVER PWA COMPONENT                            */
/* -------------------------------------------------------------------------- */

export default function DriverPwaPage() {
  const toast = notify;

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<"map" | "deliveries" | "stats" | "settings">("map");
  const [isOnline, setIsOnline] = useState(true);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);

  const isOnlineRef = useRef(isOnline);
  const voiceMutedRef = useRef(voiceMuted);
  const togglingAvailabilityRef = useRef(false);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  // PWA Install, Notification & Live GPS State
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>("default");
  const [gpsManuallyPaused, setGpsManuallyPaused] = useState(false);
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [driverGps, setDriverGps] = useState<{ lat: number; lng: number } | null>(null);
  const [lastGpsSyncedAt, setLastGpsSyncedAt] = useState<number | null>(null);
  const gpsWatchRef = useRef<number | null>(null);
  const gpsLastPostedAtRef = useRef<number>(0);
  const gpsPendingCoordsRef = useRef<{
    lat: number;
    lng: number;
    heading?: number;
    speed?: number;
    accuracy_m?: number;
  } | null>(null);
  const gpsThrottleTimerRef = useRef<number | null>(null);
  const gpsPostInFlightRef = useRef<boolean>(false);

  // Auth & Feed state
  const [driverToken, setDriverToken] = useState<string>("");
  const [tokenReady, setTokenReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [googleMapsApiKey, setGoogleMapsApiKey] = useState<string | null>(null);

  // Login Form state
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [loginSecret, setLoginSecret] = useState("");
  const [showLoginSecret, setShowLoginSecret] = useState(false);
  const [loginStoreSlug, setLoginStoreSlug] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [driverAuthMode, setDriverAuthMode] = useState<"password" | "otp">("password");
  const [driverAuthCfg, setDriverAuthCfg] = useState({
    email_password: true,
    mobile_otp: true,
  });

  useEffect(() => {
    const slugParam = loginStoreSlug.trim() ? `?store_slug=${encodeURIComponent(loginStoreSlug.trim())}` : "";
    fetch(`/api/v1/public/portals/auth-config${slugParam}`, {
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          body: {
            data?: {
              portal_auth?: {
                driver?: {
                  email_password?: boolean;
                  mobile_otp?: boolean;
                };
              };
            };
          } | null,
        ) => {
          const d = body?.data?.portal_auth?.driver;
          if (!d) return;
          const next = {
            email_password: d.email_password !== false,
            mobile_otp: d.mobile_otp !== false,
          };
          setDriverAuthCfg(next);
          if (!next.email_password && next.mobile_otp) setDriverAuthMode("otp");
          else if (!next.mobile_otp && next.email_password) setDriverAuthMode("password");
        },
      )
      .catch(() => {});
  }, [loginStoreSlug]);

  // Active Order & Offer Modal state
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [incomingAlertOrder, setIncomingAlertOrder] = useState<DriverOrder | null>(null);
  const [offerCountdown, setOfferCountdown] = useState<number>(30);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // OTP Verification Modal
  const [otpModalOrder, setOtpModalOrder] = useState<DriverOrder | null>(null);
  const [otpInput, setOtpInput] = useState("");
  const [codCollectedConfirmed, setCodCollectedConfirmed] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  // Mark Undeliverable / Failed Modal
  const [failModalOrder, setFailModalOrder] = useState<DriverOrder | null>(null);
  const [failReason, setFailReason] = useState<string>("");
  const [failExtraNote, setFailExtraNote] = useState<string>("");
  const [failError, setFailError] = useState<string | null>(null);

  // Masked Branded Calling state
  const [callingOrderId, setCallingOrderId] = useState<string | null>(null);
  const [maskedCallModal, setMaskedCallModal] = useState<{
    orderNumber: string;
    mode: string;
    brandName?: string | null;
    virtualNumber?: string | null;
    message?: string | null;
  } | null>(null);

  // Customer Chat Drawer
  const [chatOrder, setChatOrder] = useState<DriverOrder | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatSending, setChatSending] = useState(false);

  // Settings Form state + Hydration lock ref so polling never overwrites form edits
  const [vehicleTypeInput, setVehicleTypeInput] = useState("Motorcycle");
  const [vehicleNumberInput, setVehicleNumberInput] = useState("");
  const [licenseNumberInput, setLicenseNumberInput] = useState("");
  const [sharePhoneInput, setSharePhoneInput] = useState(true);
  const [notifyNewOrderInput, setNotifyNewOrderInput] = useState(true);
  const [notifyChatInput, setNotifyChatInput] = useState(true);
  const [noteInput, setNoteInput] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const hydratedDriverIdRef = useRef<string | null>(null);

  // Incoming offer queue tracking
  const alertedOfferIdsRef = useRef<Set<string>>(new Set());
  const dismissedOfferIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);

  // Service worker registration, install prompt & notification permission
  useEffect(() => {
    if (typeof window === "undefined") return;

    const saved = storedDriverToken();
    if (saved) setDriverToken(saved);
    setTokenReady(true);

    if ("Notification" in window) {
      setNotifPermission(Notification.permission);
    }

    const onSwMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: string; orderId?: string | null } | null;
      if (payload?.type === "DRIVER_NOTIFICATION_CLICK") {
        if (payload.orderId) {
          setSelectedOrderId(payload.orderId);
        }
        setActiveTab("map");
      }
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw-driver.js", { scope: "/driver-app" }).catch(() => {
        // SW unsupported in some previews
      });
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    apiRequest<{ data?: { api_key?: string | null; google_maps_api_key?: string | null } }>(
      "GET",
      "/api/v1/public/maps",
    )
      .then((res) => {
        const key = res?.data?.api_key ?? res?.data?.google_maps_api_key ?? null;
        if (key) setGoogleMapsApiKey(key);
      })
      .catch(() => {
        // Maps embed fallback active
      });

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, []);

  const hasActiveDeliveries = (feed?.active_orders?.length ?? 0) > 0;
  const shouldTrackGps = Boolean(
    feed?.authenticated &&
      driverToken &&
      (isOnline || hasActiveDeliveries) &&
      !gpsManuallyPaused &&
      !gpsPermissionDenied,
  );

  // Real Browser Geolocation Watcher with 15s throttled sync to POST /api/v1/driver-pwa/location
  useEffect(() => {
    if (!shouldTrackGps || typeof navigator === "undefined" || !("geolocation" in navigator)) {
      if (gpsWatchRef.current !== null && typeof navigator !== "undefined" && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      if (gpsThrottleTimerRef.current !== null) {
        window.clearTimeout(gpsThrottleTimerRef.current);
        gpsThrottleTimerRef.current = null;
      }
      gpsPendingCoordsRef.current = null;
      return;
    }

    const pushLocation = (coords: {
      lat: number;
      lng: number;
      heading?: number;
      speed?: number;
      accuracy_m?: number;
    }) => {
      if (!driverToken || gpsPostInFlightRef.current) return;
      gpsPostInFlightRef.current = true;
      gpsLastPostedAtRef.current = Date.now();
      const payload: Record<string, number> = {
        lat: coords.lat,
        lng: coords.lng,
      };
      if (coords.heading !== undefined) payload.heading = coords.heading;
      if (coords.speed !== undefined) payload.speed = coords.speed;
      if (coords.accuracy_m !== undefined) payload.accuracy_m = coords.accuracy_m;

      apiRequest(
        "POST",
        "/api/v1/driver-pwa/location",
        payload,
        driverToken,
      )
        .then(() => {
          setLastGpsSyncedAt(Date.now());
        })
        .catch(() => {
          // Silently ignore transient GPS sync errors; next interval will retry
        })
        .finally(() => {
          gpsPostInFlightRef.current = false;
        });
    };

    const scheduleLocationSync = (coords: {
      lat: number;
      lng: number;
      heading?: number;
      speed?: number;
      accuracy_m?: number;
    }) => {
      const elapsed = Date.now() - gpsLastPostedAtRef.current;
      if (elapsed >= GPS_LOCATION_THROTTLE_MS) {
        if (gpsThrottleTimerRef.current !== null) {
          window.clearTimeout(gpsThrottleTimerRef.current);
          gpsThrottleTimerRef.current = null;
        }
        gpsPendingCoordsRef.current = null;
        pushLocation(coords);
        return;
      }

      gpsPendingCoordsRef.current = coords;
      if (gpsThrottleTimerRef.current === null) {
        const delay = Math.max(250, GPS_LOCATION_THROTTLE_MS - elapsed);
        gpsThrottleTimerRef.current = window.setTimeout(() => {
          gpsThrottleTimerRef.current = null;
          const queued = gpsPendingCoordsRef.current;
          gpsPendingCoordsRef.current = null;
          if (queued) {
            pushLocation(queued);
          }
        }, delay);
      }
    };

    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const rawHeading = pos.coords.heading;
        const rawSpeedMs = pos.coords.speed;
        const rawAccuracy = pos.coords.accuracy;
        const telemetry: {
          lat: number;
          lng: number;
          heading?: number;
          speed?: number;
          accuracy_m?: number;
        } = { lat, lng };
        if (
          typeof rawHeading === "number" &&
          Number.isFinite(rawHeading) &&
          rawHeading >= 0 &&
          rawHeading <= 360
        ) {
          telemetry.heading = Number(rawHeading.toFixed(2));
        }
        if (typeof rawSpeedMs === "number" && Number.isFinite(rawSpeedMs) && rawSpeedMs >= 0) {
          telemetry.speed = Math.min(300, Number((rawSpeedMs * 3.6).toFixed(2)));
        }
        if (typeof rawAccuracy === "number" && Number.isFinite(rawAccuracy) && rawAccuracy >= 0) {
          telemetry.accuracy_m = Math.min(10000, Number(rawAccuracy.toFixed(2)));
        }
        setDriverGps({ lat, lng });
        scheduleLocationSync(telemetry);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsPermissionDenied(true);
        }
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 },
    );

    return () => {
      if (gpsWatchRef.current !== null && "geolocation" in navigator) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      if (gpsThrottleTimerRef.current !== null) {
        window.clearTimeout(gpsThrottleTimerRef.current);
        gpsThrottleTimerRef.current = null;
      }
      gpsPendingCoordsRef.current = null;
    };
  }, [shouldTrackGps, driverToken]);

  const fetchDriverFeed = useCallback(
    async (tokenOverride?: string, silent = false) => {
      const tok = tokenOverride !== undefined ? tokenOverride : driverToken;
      if (!tok) {
        setFeed({
          authenticated: false,
          driver: null,
          available_drivers: [],
          incoming_offers: [],
          active_orders: [],
          completed_orders: [],
          statistics: null,
        });
        if (!silent) setLoading(false);
        return;
      }

      if (!silent) setLoading(true);
      try {
        const res = await apiRequest<{ data: FeedResponse }>(
          "GET",
          "/api/v1/driver-pwa/feed",
          undefined,
          tok,
        );
        const data = res.data;
        setFeed(data);

        if (data.driver) {
          if (typeof data.driver.is_online === "boolean" && !togglingAvailabilityRef.current) {
            setIsOnline(data.driver.is_online);
            isOnlineRef.current = data.driver.is_online;
          }

          const srvLat = data.driver.driver_lat ?? data.driver.last_lat ?? null;
          const srvLng = data.driver.driver_lng ?? data.driver.last_lng ?? null;
          if (
            typeof srvLat === "number" &&
            typeof srvLng === "number" &&
            Number.isFinite(srvLat) &&
            Number.isFinite(srvLng) &&
            (srvLat !== 0 || srvLng !== 0)
          ) {
            setDriverGps((prev) => prev ?? { lat: srvLat, lng: srvLng });
          }

          if (hydratedDriverIdRef.current !== data.driver.id) {
            hydratedDriverIdRef.current = data.driver.id;
            setVehicleTypeInput(
              normalizeVehicleType(data.driver.vehicle_type || data.driver.vehicle),
            );
            setVehicleNumberInput((data.driver.vehicle_number || "").trim());
            setLicenseNumberInput((data.driver.license_number || "").trim());
            setSharePhoneInput(data.driver.share_phone);
            setNotifyNewOrderInput(data.driver.notify_new_order);
            setNotifyChatInput(data.driver.notify_chat);
            setNoteInput(data.driver.note || "");
          }
        }

        // Clean up dismissed IDs for offers no longer in incoming_offers
        const currentIds = new Set((data.incoming_offers || []).map((o) => o.id));
        for (const oldId of Array.from(alertedOfferIdsRef.current)) {
          if (!currentIds.has(oldId)) {
            alertedOfferIdsRef.current.delete(oldId);
            dismissedOfferIdsRef.current.delete(oldId);
          }
        }

        // Fire popup + OS notification + audio chime for unseen ready incoming delivery orders
        const effectiveOnline =
          typeof data.driver?.is_online === "boolean"
            ? data.driver.is_online
            : isOnlineRef.current;

        if (data.authenticated && effectiveOnline && data.incoming_offers?.length > 0) {
          const nextOffer = data.incoming_offers.find(
            (o) => !alertedOfferIdsRef.current.has(o.id) && !dismissedOfferIdsRef.current.has(o.id),
          );
          if (nextOffer) {
            alertedOfferIdsRef.current.add(nextOffer.id);
            setIncomingAlertOrder((curr) => curr ?? nextOffer);
            setOfferCountdown(30);
            if (initialLoadDoneRef.current && data.driver?.notify_new_order !== false) {
              if (!voiceMutedRef.current) playIncomingOrderChime();
              void dispatchBrowserOrderNotification(nextOffer);
            }
          }
        }
        initialLoadDoneRef.current = true;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setDriverToken("");
          saveDriverToken("");
          setFeed((prev) =>
            prev
              ? { ...prev, authenticated: false, driver: null }
              : {
                  authenticated: false,
                  driver: null,
                  available_drivers: [],
                  incoming_offers: [],
                  active_orders: [],
                  completed_orders: [],
                  statistics: null,
                },
          );
          if (!silent) {
            setLoginError(err.message);
            toast.error(err.message);
          }
        } else if (!silent) {
          const msg = err instanceof ApiError ? err.message : "Could not load driver feed.";
          setLoginError(msg);
          toast.error(msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [driverToken, toast],
  );

  useEffect(() => {
    if (!tokenReady) return;
    void fetchDriverFeed(undefined, false);
  }, [tokenReady, fetchDriverFeed]);

  const pollEnabled = Boolean(feed?.authenticated && driverToken && (isOnline || hasActiveDeliveries));

  useSmartPoll(
    async () => {
      if (pollEnabled) {
        await fetchDriverFeed(undefined, true);
      }
    },
    10_000,
    { enabled: pollEnabled, immediate: false },
  );

  // Countdown timer for incoming order popup — dismiss cleanly to queue at 0
  useEffect(() => {
    if (!incomingAlertOrder) return;
    if (offerCountdown <= 0) {
      dismissedOfferIdsRef.current.add(incomingAlertOrder.id);
      setIncomingAlertOrder(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setOfferCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [incomingAlertOrder, offerCountdown]);

  // Load chat thread & poll every 5s while chat drawer is open
  const fetchChatThread = useCallback(
    async (orderId: string) => {
      try {
        const res = await apiRequest<{ data: { messages: ChatMessage[] } }>(
          "GET",
          `/api/v1/driver-pwa/orders/${orderId}/messages`,
          undefined,
          driverToken,
        );
        setChatMessages(res.data?.messages || []);
      } catch {
        // Keep last state
      } finally {
        setChatLoading(false);
      }
    },
    [driverToken],
  );

  useEffect(() => {
    if (!chatOrder) return;
    setChatLoading(true);
  }, [chatOrder]);

  useSmartPoll(
    async () => {
      if (!chatOrder) return;
      await fetchChatThread(chatOrder.id);
    },
    5000,
    { enabled: Boolean(chatOrder) },
  );

  const focusedOrder = useMemo<DriverOrder | null>(() => {
    if (!feed) return null;
    const allActive = feed.active_orders || [];
    if (selectedOrderId) {
      const found =
        allActive.find((o) => o.id === selectedOrderId) ||
        feed.incoming_offers?.find((o) => o.id === selectedOrderId) ||
        feed.completed_orders?.find((o) => o.id === selectedOrderId);
      if (found) return found;
    }
    return allActive[0] || feed.incoming_offers?.[0] || null;
  }, [feed, selectedOrderId]);

  /* ------------------------------------------------------------------------ */
  /*                                 HANDLERS                                 */
  /* ------------------------------------------------------------------------ */

  async function handleEnableNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      toast.error("Browser notifications are not supported on this device.");
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    if (perm === "granted") {
      toast.success("Push order alerts enabled.");
    } else if (perm === "denied") {
      toast.error("Notifications blocked in browser settings.");
    }
  }

  async function handleInstallPwa() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstallPrompt(null);
      toast.success("Driver App installed on your device.");
    }
  }

  async function handleToggleAvailability() {
    if (togglingAvailability) return;
    const next = !isOnline;
    setTogglingAvailability(true);
    togglingAvailabilityRef.current = true;
    setIsOnline(next);
    isOnlineRef.current = next;
    try {
      const res = await apiRequest<{ data?: { is_online?: boolean } }>(
        "POST",
        "/api/v1/driver-pwa/availability",
        { is_online: next },
        driverToken,
      );
      const confirmed =
        typeof res?.data?.is_online === "boolean" ? res.data.is_online : next;
      setIsOnline(confirmed);
      isOnlineRef.current = confirmed;
      toast.info(
        confirmed
          ? "You are now ONLINE and receiving delivery orders."
          : "You are now OFFLINE. Incoming offers are paused.",
      );
      if (confirmed) {
        void fetchDriverFeed(undefined, true);
      }
    } catch (err) {
      setIsOnline(!next);
      isOnlineRef.current = !next;
      toast.error(
        err instanceof ApiError
          ? err.message
          : "Could not update online duty status.",
      );
    } finally {
      setTogglingAvailability(false);
      togglingAvailabilityRef.current = false;
    }
  }

  function handleToggleGpsControl() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      toast.error("Geolocation is not supported on this device.");
      return;
    }
    if (gpsPermissionDenied) {
      setGpsPermissionDenied(false);
      setGpsManuallyPaused(false);
      toast.info("Requesting live GPS location permission...");
      return;
    }
    setGpsManuallyPaused((prev) => {
      const nextPaused = !prev;
      toast.info(
        nextPaused
          ? "Live GPS location sharing paused."
          : "Live GPS location sharing resumed.",
      );
      return nextPaused;
    });
  }

  async function handleDriverLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    const cleanEmail = loginIdentifier.trim();
    if (!cleanEmail || !loginSecret) {
      const msg = "Enter your staff email address and password.";
      setLoginError(msg);
      toast.error(msg);
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await apiRequest<{
        data: { driver_token: string; staff_id: string; name: string };
      }>("POST", "/api/v1/driver-pwa/auth", {
        email: cleanEmail,
        password: loginSecret,
        store_slug: loginStoreSlug.trim() || undefined,
      });
      const tok = res.data.driver_token;
      hydratedDriverIdRef.current = null;
      initialLoadDoneRef.current = false;
      setDriverToken(tok);
      saveDriverToken(tok);
      toast.success(`Signed in as ${res.data.name}`);
      await fetchDriverFeed(tok, false);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Invalid email, password, or missing delivery permissions.";
      setLoginError(msg);
      toast.error(msg);
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleLogoutDriver() {
    try {
      await apiRequest("POST", "/api/v1/driver-pwa/logout", {}, driverToken);
    } catch {
      // Proceed with local sign-out even if server session already expired
    }
    hydratedDriverIdRef.current = null;
    initialLoadDoneRef.current = false;
    setDriverToken("");
    setLoginError(null);
    saveDriverToken("");
    setFeed((prev) => (prev ? { ...prev, authenticated: false, driver: null } : null));
    toast.info("Signed out of Driver PWA.");
  }

  async function handleAcceptOrder(order: DriverOrder) {
    setActionBusyId(order.id);
    try {
      await apiRequest(
        "POST",
        `/api/v1/driver-pwa/orders/${order.id}/accept`,
        {},
        driverToken,
      );
      toast.success(`Accepted #${order.number}. Tap "Start Delivery" when heading out.`);
      dismissedOfferIdsRef.current.add(order.id);
      setIncomingAlertOrder(null);
      setSelectedOrderId(order.id);
      setActiveTab("map");
      await fetchDriverFeed(undefined, true);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not accept order.");
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleDeclineOffer(order: DriverOrder) {
    dismissedOfferIdsRef.current.add(order.id);
    alertedOfferIdsRef.current.add(order.id);
    setIncomingAlertOrder(null);
    try {
      await apiRequest(
        "POST",
        `/api/v1/driver-pwa/orders/${order.id}/status`,
        { status: "declined" },
        driverToken,
      );
      toast.info(`Skipped Order #${order.number}`);
      await fetchDriverFeed(undefined, true);
    } catch {
      // Offer already skipped locally
    }
  }

  async function handleCallCustomer(order: DriverOrder) {
    if (callingOrderId === order.id) return;
    setCallingOrderId(order.id);
    try {
      const res = await apiRequest<{
        data?: {
          mode?: string;
          virtual_number?: string | null;
          fallback_phone?: string | null;
          brand_name?: string | null;
          message?: string | null;
        };
        mode?: string;
        virtual_number?: string | null;
        fallback_phone?: string | null;
        brand_name?: string | null;
        message?: string | null;
      }>("POST", `/api/v1/driver-pwa/orders/${encodeURIComponent(order.id)}/call-customer`, {}, driverToken);

      const payload = res.data ?? res;
      const mode = String(payload?.mode || "click_to_call").toLowerCase();
      const virtualNumber = payload?.virtual_number ?? null;
      const fallbackPhone = payload?.fallback_phone ?? null;
      const brandName = payload?.brand_name ?? null;
      const serverMessage = payload?.message ?? null;

      if (mode === "virtual_number" && virtualNumber) {
        toast.info("Dialing protected company delivery number...");
        setMaskedCallModal({
          orderNumber: order.number,
          mode,
          brandName,
          virtualNumber,
          message: serverMessage || "Dial the company delivery number below to connect safely with the customer.",
        });
        window.location.href = `tel:${virtualNumber}`;
        return;
      }

      if ((mode === "direct" || mode === "fallback") && fallbackPhone) {
        window.location.href = `tel:${fallbackPhone}`;
        return;
      }

      toast.success("Connecting via Company Delivery Line — answer the incoming call...");
      setMaskedCallModal({
        orderNumber: order.number,
        mode,
        brandName,
        virtualNumber,
        message:
          serverMessage ||
          "Connecting via Company Delivery Line — answer the incoming call on your registered mobile to bridge with the customer.",
      });
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Could not connect masked delivery call.";
      toast.error(msg);
    } finally {
      setCallingOrderId(null);
    }
  }

  function openOtpHandoverModal(order: DriverOrder) {
    setOtpError(null);
    setOtpInput("");
    setCodCollectedConfirmed(false);
    setOtpModalOrder(order);
  }

  function openFailedModal(order: DriverOrder) {
    setFailError(null);
    setFailReason("");
    setFailExtraNote("");
    setFailModalOrder(order);
  }

  async function handleUpdateOrderStatus(
    order: DriverOrder,
    nextStatus: "out_for_delivery" | "arrived" | "delivered" | "failed",
    options?: { otp?: string; reason?: string; note?: string },
  ) {
    setActionBusyId(order.id);
    setOtpError(null);
    setFailError(null);
    try {
      const payload: Record<string, unknown> = { status: nextStatus };
      if (options?.otp) payload.otp = options.otp;
      if (options?.reason) payload.reason = options.reason;
      if (options?.note) payload.note = options.note;

      await apiRequest(
        "POST",
        `/api/v1/driver-pwa/orders/${order.id}/status`,
        payload,
        driverToken,
      );
      const label =
        nextStatus === "arrived"
          ? `Marked arrived at ${order.customer_name}'s location`
          : nextStatus === "delivered"
          ? `Order #${order.number} verified & delivered`
          : nextStatus === "failed"
          ? `Order #${order.number} marked undeliverable (${options?.reason || "Failed"})`
          : `Order #${order.number} is now Out for Delivery`;
      toast.success(label);
      setOtpModalOrder(null);
      setOtpInput("");
      setCodCollectedConfirmed(false);
      setFailModalOrder(null);
      setFailReason("");
      setFailExtraNote("");
      await fetchDriverFeed(undefined, true);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Could not update delivery status.";
      if (nextStatus === "delivered") {
        setOtpError(msg);
      } else if (nextStatus === "failed") {
        setFailError(msg);
      } else {
        toast.error(msg);
      }
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const cleanVehicleType = normalizeVehicleType(vehicleTypeInput);
      const cleanVehicleNumber = vehicleNumberInput.trim().toUpperCase();
      const cleanLicenseNumber = licenseNumberInput.trim().toUpperCase();
      const cleanNote = noteInput.trim();
      await apiRequest(
        "PUT",
        "/api/v1/driver-pwa/settings",
        {
          vehicle_type: cleanVehicleType,
          vehicle_number: cleanVehicleNumber || null,
          license_number: cleanLicenseNumber || null,
          vehicle: cleanVehicleType,
          share_phone: sharePhoneInput,
          notify_new_order: notifyNewOrderInput,
          notify_chat: notifyChatInput,
          note: cleanNote,
        },
        driverToken,
      );
      toast.success("Driver profile & vehicle details saved.");
      hydratedDriverIdRef.current = null;
      await fetchDriverFeed(undefined, true);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save driver settings.");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSendChatReply(e: React.FormEvent) {
    e.preventDefault();
    if (!chatOrder || !chatDraft.trim()) return;
    setChatSending(true);
    try {
      const res = await apiRequest<{ data: { messages: ChatMessage[] } }>(
        "POST",
        `/api/v1/driver-pwa/orders/${chatOrder.id}/messages`,
        { body: chatDraft.trim() },
        driverToken,
      );
      setChatMessages(res.data?.messages || []);
      setChatDraft("");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Could not send message.");
    } finally {
      setChatSending(false);
    }
  }

  /* ------------------------------------------------------------------------ */
  /*                     UNAUTHENTICATED DRIVER LOGIN SCREEN                  */
  /* ------------------------------------------------------------------------ */

  if (loading && !feed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-600">
        <div className="flex flex-col items-center gap-3">
          <div className="size-7 animate-spin rounded-full border-2 border-slate-200 border-t-[#2563eb]" />
          <span className="text-[13px] font-medium">Checking driver session...</span>
        </div>
      </div>
    );
  }

  if (!feed || !feed.authenticated || !feed.driver) {
    return (
      <div className="flex min-h-screen flex-col justify-between bg-slate-50 p-4 text-slate-900 sm:p-8">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-2xl bg-[#2563eb] text-white shadow-sm">
              <Navigation size={19} />
            </div>
            <div>
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                Online Storefront Delivery
              </span>
              <h1 className="text-[15px] font-semibold text-slate-900">Driver Partner Companion App</h1>
            </div>
          </div>
          <Link
            href="/online-store/delivery-map"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[12.5px] font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50"
          >
            <ArrowLeft size={14} />
            Back to Delivery Map
          </Link>
        </div>

        <div className="mx-auto my-auto w-full max-w-md py-8">
          <div className="rounded-[28px] border border-slate-200/90 bg-white p-7 shadow-xl sm:p-8">
            <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-[#2563eb] text-white shadow-md">
              <Bike size={26} />
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
              Delivery Fleet Portal
            </span>
            <h2 className="mt-2.5 text-2xl font-semibold tracking-tight text-slate-900">
              Driver Sign In
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {driverAuthCfg.email_password && driverAuthCfg.mobile_otp
                ? "Sign in with your Email & Password or Mobile + OTP."
                : driverAuthCfg.email_password
                  ? "Sign in with your staff Email & Password."
                  : driverAuthCfg.mobile_otp
                    ? "Sign in with your registered Mobile Number + OTP."
                    : "Driver Companion App sign-in is currently disabled."}
            </p>

            {!driverAuthCfg.email_password && !driverAuthCfg.mobile_otp ? (
              <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-[13px] text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                All login methods for the Driver Companion App are currently disabled by your store administrator. Please contact your store manager.
              </div>
            ) : (
              <>
                {driverAuthCfg.email_password && driverAuthCfg.mobile_otp ? (
                  <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                    <button
                      type="button"
                      onClick={() => setDriverAuthMode("password")}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                        driverAuthMode === "password" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Email &amp; Password
                    </button>
                    <button
                      type="button"
                      onClick={() => setDriverAuthMode("otp")}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition cursor-pointer ${
                        driverAuthMode === "otp" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                      }`}
                    >
                      Mobile + OTP
                    </button>
                  </div>
                ) : null}

                {loginError ? (
                  <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-[12.5px] font-medium text-rose-700">
                    <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-600" />
                    <span>{loginError}</span>
                  </div>
                ) : null}

                {driverAuthMode === "otp" && driverAuthCfg.mobile_otp ? (
                  <div className="mt-5">
                    <PortalOtpLoginBox
                      portal="driver"
                      storeSlug={loginStoreSlug}
                      accentClass="bg-sky-600 hover:bg-sky-700 text-white"
                      onAuthenticated={(data) => {
                        saveDriverToken(data.token);
                        hydratedDriverIdRef.current = null;
                        initialLoadDoneRef.current = false;
                        setDriverToken(data.token);
                      }}
                    />
                  </div>
                ) : (
                  <form onSubmit={handleDriverLogin} className="mt-6 space-y-4">
                    <div>
                      <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                        Staff Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={loginIdentifier}
                        onChange={(e) => {
                          setLoginIdentifier(e.target.value);
                          if (loginError) setLoginError(null);
                        }}
                        placeholder="driver@yourstore.com"
                        className="h-11 w-full rounded-xl border border-line bg-bg/60 px-3.5 text-[13.5px] font-medium text-ink outline-none transition focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          type={showLoginSecret ? "text" : "password"}
                          required
                          value={loginSecret}
                          onChange={(e) => {
                            setLoginSecret(e.target.value);
                            if (loginError) setLoginError(null);
                          }}
                          placeholder="Enter your staff password"
                          className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-3.5 pr-10 text-[13.5px] font-medium text-ink outline-none transition focus:border-accent focus:bg-surface"
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginSecret((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          tabIndex={-1}
                        >
                          {showLoginSecret ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Store Slug (Optional)
                      </label>
                      <input
                        type="text"
                        value={loginStoreSlug}
                        onChange={(e) => setLoginStoreSlug(e.target.value)}
                        placeholder="Leave blank for default store"
                        className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={authSubmitting}
                      className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 text-[14px] font-semibold text-white shadow-md transition hover:bg-sky-700 disabled:opacity-60 cursor-pointer"
                    >
                      <span>{authSubmitting ? "Verifying Credentials..." : "Launch Driver App"}</span>
                      <ArrowRight size={16} />
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>

        <div className="text-center text-[12px] text-slate-400">
          Real-time Online Storefront Delivery Dispatch &amp; Route Navigation
        </div>
      </div>
    );
  }

  const driver = feed?.driver;
  const stats = feed?.statistics;
  const activeOrders = feed?.active_orders || [];
  const incomingOffers = feed?.incoming_offers || [];
  const completedOrders = feed?.completed_orders || [];

  const driverVehicleType = normalizeVehicleType(driver?.vehicle_type || driver?.vehicle);
  const driverVehicleNumber = (driver?.vehicle_number || "").trim();

  const focusedStage = focusedOrder ? getDeliveryStage(focusedOrder) : null;
  const tripProgressPercent = !focusedStage
    ? 0
    : focusedStage === "delivered" || focusedStage === "failed"
    ? 100
    : focusedStage === "arrived"
    ? 86
    : focusedStage === "out_for_delivery"
    ? 58
    : focusedStage === "assigned"
    ? 30
    : 12;

  const focusedLiveDistance =
    focusedOrder && driverGps && focusedOrder.has_coordinates && focusedOrder.latitude && focusedOrder.longitude
      ? computeDistanceKm(driverGps.lat, driverGps.lng, focusedOrder.latitude, focusedOrder.longitude)
      : focusedOrder?.distance_km ?? null;

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 pb-24 text-slate-900 antialiased lg:pb-10">
      {/* ==================================================================== */}
      {/*                      TOP DRIVER HEADER BAR                           */}
      {/* ==================================================================== */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          {/* Left: Driver Identity */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[#2563eb] text-[13px] font-semibold text-white shadow-sm">
              {driver?.name ? driver.name.slice(0, 2).toUpperCase() : "DR"}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="truncate text-[14px] font-semibold text-slate-900">{driver?.name}</p>
                <span className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  <VehicleBadgeIcon vehicle={driverVehicleType} size={12} />
                  <span>{driverVehicleType}</span>
                  {driverVehicleNumber ? (
                    <span className="ml-0.5 rounded bg-slate-200/80 px-1.5 py-0.25 font-mono text-[10px] font-semibold text-slate-800">
                      {driverVehicleNumber}
                    </span>
                  ) : null}
                </span>
              </div>
              <p className="truncate text-[11.5px] text-slate-500">
                {driver?.store_name} {driver?.store_address ? `• ${driver.store_address}` : ""}
              </p>
            </div>
          </div>

          {/* Center Desktop Navigation Tabs */}
          <nav className="hidden lg:flex items-center gap-1.5 rounded-2xl border border-slate-200/80 bg-slate-100/70 p-1">
            {[
              { id: "map", label: "Live Map & Route", badge: activeOrders.length, Icon: Navigation },
              {
                id: "deliveries",
                label: "Delivery Orders",
                badge: incomingOffers.length + activeOrders.length,
                Icon: ShoppingBag,
              },
              { id: "stats", label: "Performance & COD", badge: 0, Icon: BarChart3 },
              { id: "settings", label: "Partner Settings", badge: 0, Icon: SlidersHorizontal },
            ].map((tab) => {
              const active = activeTab === tab.id;
              const TIcon = tab.Icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold transition cursor-pointer ${
                    active
                      ? "bg-[#2563eb] text-white shadow-2xs"
                      : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
                  }`}
                >
                  <TIcon size={14} />
                  <span>{tab.label}</span>
                  {tab.badge > 0 ? (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${
                        active ? "bg-white text-[#2563eb]" : "bg-blue-100 text-[#2563eb]"
                      }`}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-2">
            {installPrompt ? (
              <button
                type="button"
                onClick={() => void handleInstallPwa()}
                className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 text-[12px] font-semibold text-[#2563eb] transition hover:bg-blue-100 cursor-pointer"
              >
                <Download size={13} />
                Install App
              </button>
            ) : null}

            {notifPermission === "default" ? (
              <button
                type="button"
                onClick={() => void handleEnableNotifications()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-[12px] font-semibold text-amber-800 transition hover:bg-amber-100 cursor-pointer"
                title="Enable push notifications for new delivery orders"
              >
                <BellRing size={13} />
                <span className="hidden sm:inline">Enable Alerts</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleToggleGpsControl}
              title={
                shouldTrackGps && driverGps
                  ? `GPS Live${lastGpsSyncedAt ? ` · synced ${new Date(lastGpsSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`
                  : gpsPermissionDenied
                  ? "GPS permission denied — tap to retry"
                  : "Live GPS paused — tap to enable"
              }
              className={`hidden md:inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-[11.5px] font-semibold transition cursor-pointer ${
                shouldTrackGps && driverGps
                  ? "border-sky-200 bg-sky-50 text-sky-700"
                  : gpsPermissionDenied
                  ? "border-amber-200 bg-amber-50 text-amber-700"
                  : "border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100"
              }`}
            >
              <LocateFixed size={13} className={shouldTrackGps && driverGps ? "text-sky-600" : ""} />
              <span>
                {shouldTrackGps && driverGps
                  ? "GPS Live"
                  : gpsPermissionDenied
                  ? "GPS Denied"
                  : shouldTrackGps
                  ? "GPS..."
                  : "GPS Off"}
              </span>
            </button>

            <button
              type="button"
              disabled={togglingAvailability}
              onClick={() => void handleToggleAvailability()}
              className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-semibold shadow-2xs transition cursor-pointer disabled:opacity-60 ${
                isOnline
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  : "border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200/70"
              }`}
            >
              <span
                className={`size-2 rounded-full ${
                  isOnline ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                }`}
              />
              <span className="hidden min-[380px]:inline">
                {togglingAvailability ? "SAVING..." : isOnline ? "ONLINE" : "OFFLINE"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleLogoutDriver()}
              title="Sign Out of Driver App"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12px] font-semibold text-rose-700 transition hover:bg-rose-100 cursor-pointer"
            >
              <LogOut size={13} />
              <span className="hidden md:inline">Sign Out</span>
            </button>

            <Link
              href="/online-store/delivery-map"
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <span>Delivery Map</span>
              <ExternalLink size={12} />
            </Link>
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/*                        MAIN CONTENT AREA                             */}
      {/* ==================================================================== */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-5 sm:px-6 lg:px-8">
        {/* TAB 1: LIVE MAP & ROUTE */}
        {activeTab === "map" ? (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left 7 Cols: Route Map + Trip Telemetry */}
            <div className="flex flex-col gap-4 lg:col-span-7">
              <div className="relative h-[460px] w-full sm:h-[540px] lg:h-[600px]">
                <DriverRouteMapCanvas
                  order={focusedOrder}
                  storeName={driver?.store_name || "Store"}
                  storeAddress={driver?.store_address || ""}
                  storeLat={driver?.store_lat ?? 12.9716}
                  storeLng={driver?.store_lng ?? 77.5946}
                  storeHasCoords={Boolean(driver?.store_has_coordinates)}
                  driverGps={driverGps}
                  gpsActive={shouldTrackGps && driverGps !== null}
                  onToggleGps={handleToggleGpsControl}
                  googleMapsApiKey={googleMapsApiKey}
                  voiceMuted={voiceMuted}
                  onToggleVoice={() => {
                    setVoiceMuted((v) => !v);
                    toast.info(voiceMuted ? "Audio chime alerts enabled" : "Audio chime alerts muted");
                  }}
                />
              </div>

              {/* Bottom Trip Telemetry Card */}
              {focusedOrder ? (
                <div className="rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-xs">
                  <div className="grid grid-cols-3 divide-x divide-slate-200/80 text-center">
                    <div>
                      <p className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                        {focusedOrder.deliver_by_time}
                      </p>
                      <p className="mt-0.5 text-[11.5px] font-medium text-slate-500">deliver by</p>
                    </div>
                    <div>
                      <p className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                        {focusedOrder.eta_minutes ?? "—"}
                      </p>
                      <p className="mt-0.5 text-[11.5px] font-medium text-slate-500">min est.</p>
                    </div>
                    <div>
                      <p className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
                        {focusedLiveDistance !== null ? focusedLiveDistance : "—"}
                      </p>
                      <p className="mt-0.5 text-[11.5px] font-medium text-slate-500">
                        {driverGps ? "km (GPS)" : "km route"}
                      </p>
                    </div>
                  </div>

                  {/* Clean Progress Bar with Lucide Icons */}
                  <div className="mt-4 flex items-center gap-3">
                    <span
                      className="flex size-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600"
                      title="Store Pickup"
                    >
                      <Store size={14} />
                    </span>
                    <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#2563eb] transition-all duration-500"
                        style={{ width: `${tripProgressPercent}%` }}
                      />
                    </div>
                    <span
                      className="flex size-7 items-center justify-center rounded-lg bg-blue-50 text-[#2563eb]"
                      title="Customer Drop-off"
                    >
                      <Flag size={14} />
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Right 5 Cols: Incoming Offers + Active Order Card + Queue Switcher */}
            <div className="flex flex-col gap-4 lg:col-span-5">
              {incomingOffers.length > 0 ? (
                <div className="rounded-[24px] border-2 border-[#2563eb] bg-white p-5 shadow-md">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                      <Bell size={12} />
                      {incomingOffers.length} New Storefront{" "}
                      {incomingOffers.length === 1 ? "Order" : "Orders"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIncomingAlertOrder(incomingOffers[0]);
                        setOfferCountdown(30);
                      }}
                      className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#2563eb] hover:underline cursor-pointer"
                    >
                      <span>Open Offer Popup</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {incomingOffers.slice(0, 3).map((offer) => {
                      const cod = isCodOrder(offer);
                      return (
                        <div
                          key={offer.id}
                          className="flex items-start justify-between gap-3 rounded-2xl bg-slate-50 p-3.5"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[13px] font-semibold text-slate-900">
                                #{offer.number}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                                  cod
                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                <Wallet size={10} />
                                {cod
                                  ? `Collect COD ${formatInr(getCodCollectPaise(offer))}`
                                  : `Prepaid ${formatInr(offer.total_paise)}`}
                              </span>
                            </div>
                            <p className="truncate text-[11.5px] text-slate-600">
                              <span className="font-semibold text-slate-700">Pickup:</span> {offer.store_name}
                            </p>
                            <p className="truncate text-[11.5px] text-slate-500">
                              <span className="font-semibold text-slate-700">Drop:</span> {offer.customer_name} •{" "}
                              {[offer.address, offer.city].filter(Boolean).join(", ") || "Customer location"}
                              {offer.distance_km !== null ? ` • ${offer.distance_km} km` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={actionBusyId === offer.id}
                            onClick={() => void handleAcceptOrder(offer)}
                            className="shrink-0 rounded-xl bg-[#2563eb] px-3.5 py-2 text-[12px] font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                          >
                            Accept
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {/* Focused Active Delivery Card */}
              {focusedOrder ? (
                <div className="space-y-5 rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-xs">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#2563eb]">
                          #{focusedOrder.number}
                        </span>
                        {focusedStage ? (
                          <span
                            className={`inline-flex items-center rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold ${
                              focusedStage === "arrived"
                                ? "border-teal-200 bg-teal-50 text-teal-700"
                                : focusedStage === "out_for_delivery"
                                ? "border-sky-200 bg-sky-50 text-sky-700"
                                : focusedStage === "assigned"
                                ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                                : focusedStage === "failed"
                                ? "border-rose-200 bg-rose-50 text-rose-700"
                                : "border-emerald-200 bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {formatDeliveryStageLabel(focusedStage)}
                          </span>
                        ) : null}
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                            isCodOrder(focusedOrder)
                              ? "border-amber-200 bg-amber-50 text-amber-800"
                              : "border-emerald-200 bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          <Wallet size={11} />
                          {isCodOrder(focusedOrder)
                            ? `Collect COD ${formatInr(getCodCollectPaise(focusedOrder))}`
                            : `Prepaid ${formatInr(focusedOrder.total_paise)}`}
                        </span>
                      </div>
                      <h3 className="mt-2.5 text-lg font-semibold text-slate-900">
                        {focusedOrder.customer_name}
                      </h3>
                      {(() => {
                        const isMaskedLine =
                          Boolean(focusedOrder.masked_calling_enabled) ||
                          (Boolean(focusedOrder.can_call_customer) &&
                            (!focusedOrder.customer_phone || focusedOrder.customer_phone.includes("*"))) ||
                          Boolean(focusedOrder.customer_phone && focusedOrder.customer_phone.includes("*"));
                        if (isMaskedLine) {
                          return (
                            <p className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-700">
                              <ShieldCheck size={12} />
                              <span>Protected Customer Line</span>
                            </p>
                          );
                        }
                        return focusedOrder.customer_phone ? (
                          <p className="mt-0.5 text-[12.5px] font-medium text-slate-500">
                            {focusedOrder.customer_phone}
                          </p>
                        ) : null;
                      })()}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setChatOrder(focusedOrder)}
                        className="flex size-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100 cursor-pointer"
                        title="Chat with Customer"
                      >
                        <MessageSquare size={17} />
                      </button>
                      {(() => {
                        const isMaskedLine =
                          Boolean(focusedOrder.masked_calling_enabled) ||
                          (Boolean(focusedOrder.can_call_customer) &&
                            (!focusedOrder.customer_phone || focusedOrder.customer_phone.includes("*"))) ||
                          Boolean(focusedOrder.customer_phone && focusedOrder.customer_phone.includes("*"));
                        const canCall =
                          focusedOrder.can_call_customer !== false &&
                          (isMaskedLine || Boolean(focusedOrder.customer_phone));
                        if (!canCall) return null;
                        if (isMaskedLine) {
                          return (
                            <button
                              type="button"
                              disabled={callingOrderId === focusedOrder.id}
                              onClick={() => void handleCallCustomer(focusedOrder)}
                              className="flex size-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                              title="Call Customer via Company Delivery Line"
                            >
                              {callingOrderId === focusedOrder.id ? (
                                <RefreshCw size={16} className="animate-spin" />
                              ) : (
                                <Phone size={17} />
                              )}
                            </button>
                          );
                        }
                        return (
                          <a
                            href={`tel:${focusedOrder.customer_phone}`}
                            className="flex size-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700"
                            title="Call Customer"
                          >
                            <Phone size={17} />
                          </a>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Store Origin & Drop-off Timeline */}
                  <div className="space-y-3 rounded-2xl bg-slate-50 p-4">
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-[#2563eb]">
                        <ShoppingBag size={14} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                          Store Pickup
                        </p>
                        <p className="truncate text-[13px] font-semibold text-slate-900">
                          {focusedOrder.store_name}
                        </p>
                        <p className="truncate text-[12px] text-slate-500">
                          {focusedOrder.store_address}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-start gap-3 border-t border-slate-200/80 pt-3">
                      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
                        <Home size={14} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Customer Drop-off
                        </p>
                        <p className="text-[13px] font-semibold leading-snug text-slate-900">
                          {[focusedOrder.address, focusedOrder.city, focusedOrder.pincode]
                            .filter(Boolean)
                            .join(", ") || "Customer Address"}
                        </p>
                        {focusedOrder.landmark ? (
                          <p className="mt-0.5 text-[12px] font-medium text-[#2563eb]">
                            Landmark: {focusedOrder.landmark}
                          </p>
                        ) : null}
                        {focusedOrder.order_notes ? (
                          <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-[11.5px] font-medium text-amber-800">
                            Note: {focusedOrder.order_notes}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Order Items Breakdown */}
                  {focusedOrder.lines.length > 0 ? (
                    <div>
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Order Items ({focusedOrder.items_count})
                      </p>
                      <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                        {focusedOrder.lines.map((line, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-[12.5px]"
                          >
                            <span className="truncate font-medium text-slate-700">
                              {line.qty} × {line.name}
                            </span>
                            <span className="ml-2 shrink-0 font-semibold text-slate-900 tabular-nums">
                              {formatInr(line.total_paise)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Complete Lifecycle Action Buttons */}
                  <div className="space-y-2.5 pt-1">
                    {focusedStage === "unassigned" ? (
                      <button
                        type="button"
                        disabled={actionBusyId === focusedOrder.id}
                        onClick={() => void handleAcceptOrder(focusedOrder)}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Navigation size={15} />
                        <span>Accept Delivery</span>
                      </button>
                    ) : focusedStage === "assigned" ? (
                      <button
                        type="button"
                        disabled={actionBusyId === focusedOrder.id}
                        onClick={() => void handleUpdateOrderStatus(focusedOrder, "out_for_delivery")}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <Truck size={15} />
                        <span>Start Delivery</span>
                      </button>
                    ) : focusedStage === "out_for_delivery" ? (
                      <button
                        type="button"
                        disabled={actionBusyId === focusedOrder.id}
                        onClick={() => void handleUpdateOrderStatus(focusedOrder, "arrived")}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-3 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <MapPin size={15} />
                        <span>Arrived at Customer</span>
                      </button>
                    ) : focusedStage === "arrived" ? (
                      <button
                        type="button"
                        disabled={actionBusyId === focusedOrder.id}
                        onClick={() => openOtpHandoverModal(focusedOrder)}
                        className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] px-3 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        <ShieldCheck size={15} />
                        <span>Complete Delivery &amp; Verify OTP</span>
                      </button>
                    ) : focusedStage === "failed" ? (
                      <div className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3 text-[13px] font-semibold text-rose-700">
                        <XCircle size={15} />
                        <span>Delivery Failed</span>
                      </div>
                    ) : null}

                    {focusedStage && ["assigned", "out_for_delivery", "arrived"].includes(focusedStage) ? (
                      <button
                        type="button"
                        disabled={actionBusyId === focusedOrder.id}
                        onClick={() => openFailedModal(focusedOrder)}
                        className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-[12px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle size={14} />
                        <span>Mark Undeliverable / Failed</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="rounded-[24px] border border-slate-200/80 bg-white p-8 text-center shadow-xs">
                  <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-blue-50 text-[#2563eb]">
                    <Navigation size={22} />
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-900">
                    No Active Delivery Selected
                  </h3>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500">
                    New online storefront delivery orders trigger an instant alert with customer route details and live turn-by-turn directions.
                  </p>
                </div>
              )}

              {/* Active Assigned Queue Switcher */}
              {activeOrders.length > 1 ? (
                <div className="rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-xs">
                  <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Active Assigned Deliveries ({activeOrders.length})
                  </p>
                  <div className="space-y-2">
                    {activeOrders.map((ord) => {
                      const isSelected = focusedOrder?.id === ord.id;
                      const ordStage = getDeliveryStage(ord);
                      return (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => setSelectedOrderId(ord.id)}
                          className={`flex w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                            isSelected
                              ? "border-[#2563eb] bg-blue-50/70"
                              : "border-transparent bg-slate-50 hover:border-slate-300"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-semibold text-slate-900">
                              #{ord.number} • {ord.customer_name}
                            </p>
                            <p className="truncate text-[12px] text-slate-500">
                              {ord.address || ord.city}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11.5px] font-semibold text-[#2563eb]">
                            {formatDeliveryStageLabel(ordStage)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB 2: DELIVERY ORDERS QUEUE */}
        {activeTab === "deliveries" ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-semibold tracking-tight text-slate-900">
                  Online Delivery Queue
                </h2>
                <p className="mt-0.5 text-[13px] text-slate-500">
                  Live storefront delivery orders synced with store dispatch and customer live tracking.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchDriverFeed(undefined, false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[12.5px] font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
                <span>Refresh Orders</span>
              </button>
            </div>

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
              {/* Incoming Unassigned Offers */}
              <div className="space-y-3">
                <div className="px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                    New Delivery Offers ({incomingOffers.length})
                  </span>
                </div>
                {incomingOffers.length === 0 ? (
                  <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 text-center text-[13px] font-medium text-slate-500">
                    No unassigned storefront delivery orders waiting right now.
                  </div>
                ) : (
                  incomingOffers.map((offer) => {
                    const cod = isCodOrder(offer);
                    return (
                      <div
                        key={offer.id}
                        className="space-y-3.5 rounded-[24px] border-2 border-blue-500/30 bg-white p-5 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-[#2563eb]">
                                #{offer.number}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                                  cod
                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                <Wallet size={10} />
                                {cod ? `Collect COD ${formatInr(getCodCollectPaise(offer))}` : "Prepaid"}
                              </span>
                            </div>
                            <h3 className="mt-1.5 text-lg font-semibold text-slate-900 tabular-nums">
                              {formatInr(offer.total_paise)}
                            </h3>
                            <p className="text-[12px] text-slate-500">
                              {offer.distance_km !== null ? `${offer.distance_km} km • ` : ""}
                              Deliver by {offer.deliver_by_time}
                            </p>
                          </div>
                          <span className="rounded-xl bg-slate-100 px-2.5 py-1 text-[12px] font-semibold text-slate-700">
                            {offer.items_count} items
                          </span>
                        </div>

                        <div className="space-y-2 rounded-2xl bg-slate-50 p-3.5 text-[12.5px] text-slate-700">
                          <div>
                            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[#2563eb]">
                              Pickup
                            </p>
                            <p className="font-semibold text-slate-900">{offer.store_name}</p>
                            {offer.store_address ? (
                              <p className="truncate text-[11.5px] text-slate-500">{offer.store_address}</p>
                            ) : null}
                          </div>
                          <div className="border-t border-slate-200/70 pt-2">
                            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                              Drop-off
                            </p>
                            <p className="font-semibold text-slate-900">{offer.customer_name}</p>
                            <p className="text-[11.5px] text-slate-500">
                              {[offer.address, offer.city, offer.pincode].filter(Boolean).join(", ")}
                            </p>
                          </div>
                        </div>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={actionBusyId === offer.id}
                            onClick={() => void handleAcceptOrder(offer)}
                            className="flex-1 rounded-xl bg-[#2563eb] py-2.5 text-[12.5px] font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                          >
                            Accept Delivery
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIncomingAlertOrder(offer);
                              setOfferCountdown(30);
                            }}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Details
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Active Assigned / On-Road */}
              <div className="space-y-3">
                <div className="px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Active Deliveries ({activeOrders.length})
                  </span>
                </div>
                {activeOrders.length === 0 ? (
                  <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 text-center text-[13px] font-medium text-slate-500">
                    No active orders assigned to you right now.
                  </div>
                ) : (
                  activeOrders.map((order) => {
                    const stage = getDeliveryStage(order);
                    const cod = isCodOrder(order);
                    return (
                      <div
                        key={order.id}
                        className="space-y-4 rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[12.5px] font-semibold text-[#2563eb]">
                                #{order.number}
                              </span>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                                  stage === "arrived"
                                    ? "bg-teal-50 text-teal-700"
                                    : stage === "out_for_delivery"
                                    ? "bg-sky-50 text-sky-700"
                                    : "bg-indigo-50 text-indigo-700"
                                }`}
                              >
                                {formatDeliveryStageLabel(stage)}
                              </span>
                            </div>
                            <h4 className="mt-1 text-[15px] font-semibold text-slate-900">
                              {order.customer_name}
                            </h4>
                            <p className="mt-0.5 text-[12px] text-slate-500">
                              {[order.address, order.city].filter(Boolean).join(", ")}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-[14px] font-semibold text-slate-900 tabular-nums">
                              {formatInr(order.total_paise)}
                            </p>
                            <span
                              className={`mt-1 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                cod
                                  ? "border-amber-200 bg-amber-50 text-amber-800"
                                  : "border-emerald-200 bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {cod ? `Collect COD ${formatInr(getCodCollectPaise(order))}` : "Prepaid"}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedOrderId(order.id);
                                setActiveTab("map");
                              }}
                              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-[12px] font-semibold text-slate-800 transition hover:bg-slate-100 cursor-pointer"
                            >
                              <MapPin size={13} />
                              <span>Route</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setChatOrder(order)}
                              className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer"
                            >
                              <MessageSquare size={13} />
                              <span>Chat</span>
                            </button>
                            {stage === "assigned" ? (
                              <button
                                type="button"
                                disabled={actionBusyId === order.id}
                                onClick={() => void handleUpdateOrderStatus(order, "out_for_delivery")}
                                className="flex-1 h-9 rounded-xl bg-[#2563eb] px-3 text-[12px] font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                              >
                                Start Delivery
                              </button>
                            ) : stage === "out_for_delivery" ? (
                              <button
                                type="button"
                                disabled={actionBusyId === order.id}
                                onClick={() => void handleUpdateOrderStatus(order, "arrived")}
                                className="flex-1 h-9 rounded-xl bg-slate-900 px-3 text-[12px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                              >
                                Arrived at Customer
                              </button>
                            ) : stage === "arrived" ? (
                              <button
                                type="button"
                                disabled={actionBusyId === order.id}
                                onClick={() => openOtpHandoverModal(order)}
                                className="flex-1 h-9 rounded-xl bg-[#2563eb] px-3 text-[12px] font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                              >
                                Complete &amp; Verify OTP
                              </button>
                            ) : stage === "failed" ? (
                              <span className="inline-flex flex-1 h-9 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12px] font-semibold text-rose-700">
                                <XCircle size={13} />
                                <span>Delivery Failed</span>
                              </span>
                            ) : (
                              <span className="inline-flex flex-1 h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-semibold text-emerald-700">
                                <CheckCircle2 size={13} />
                                <span>Delivered</span>
                              </span>
                            )}
                          </div>
                          {["assigned", "out_for_delivery", "arrived"].includes(stage) ? (
                            <button
                              type="button"
                              disabled={actionBusyId === order.id}
                              onClick={() => openFailedModal(order)}
                              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50/60 px-3 text-[11.5px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle size={12} />
                              <span>Mark Undeliverable / Failed</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Completed Deliveries */}
              <div className="space-y-3">
                <div className="px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Completed ({completedOrders.length})
                  </span>
                </div>
                {completedOrders.length === 0 ? (
                  <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 text-center text-[13px] font-medium text-slate-500">
                    Completed deliveries will appear here.
                  </div>
                ) : (
                  completedOrders.slice(0, 12).map((done) => {
                    const doneStage = getDeliveryStage(done);
                    const isFailed = doneStage === "failed";
                    const cod = isCodOrder(done);
                    return (
                      <div
                        key={done.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-semibold text-slate-900">
                              #{done.number}
                            </span>
                            {isFailed ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700">
                                <XCircle size={10} />
                                Failed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                                <Check size={10} />
                                Delivered
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[12px] text-slate-500">
                            {done.customer_name}
                            {done.distance_km !== null ? ` • ${done.distance_km} km` : ""}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[13.5px] font-semibold text-slate-900 tabular-nums">
                            {formatInr(done.total_paise)}
                          </p>
                          <p className="text-[11px] font-semibold uppercase text-slate-400">
                            {cod ? "COD" : "Prepaid"}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* TAB 3: PERFORMANCE & COD SETTLEMENT */}
        {activeTab === "stats" ? (
          <div className="space-y-6">
            <div>
              <h2 className="text-[20px] font-semibold tracking-tight text-slate-900">
                Delivery Performance &amp; COD Ledger
              </h2>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Live metrics aggregated directly from completed and active deliveries.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="flex min-h-[145px] flex-col justify-between rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500">Completed Deliveries</p>
                  <p className="mt-2 text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
                    {stats?.total_deliveries ?? 0}{" "}
                    <span className="text-[13px] font-medium text-slate-500">orders</span>
                  </p>
                </div>
                <p className="mt-3 text-[12px] text-slate-500">
                  {stats?.delivered_today_count ?? 0} today • {stats?.on_road_count ?? 0} on road
                </p>
              </div>

              <div className="flex min-h-[145px] flex-col justify-between rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-semibold text-slate-500">Delivered Order Value</p>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                    Live
                  </span>
                </div>
                <p className="mt-1 text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
                  {formatInr(stats?.delivered_order_value_paise ?? 0)}
                </p>
                <p className="mt-3 text-[12px] text-slate-500">
                  Delivery fees: {formatInr(stats?.delivery_fees_paise ?? 0)}
                </p>
              </div>

              <div className="flex min-h-[145px] flex-col justify-between rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500">Avg. Route ETA</p>
                  <p className="mt-2 text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
                    {stats?.avg_eta_minutes ?? 0}{" "}
                    <span className="text-[13px] font-medium text-slate-500">min</span>
                  </p>
                </div>
                <p className="mt-3 text-[12px] text-slate-500">
                  Total distance: {stats?.total_distance_km ?? 0} km
                </p>
              </div>

              <div className="flex min-h-[145px] flex-col justify-between rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs">
                <div>
                  <p className="text-[12px] font-semibold text-slate-500">Prepaid / COD Split</p>
                  <p className="mt-2 text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
                    {stats?.prepaid_orders_count ?? 0} / {stats?.cod_orders_count ?? 0}
                  </p>
                </div>
                <p className="mt-3 text-[12px] text-slate-500">
                  {stats?.prepaid_orders_count ?? 0} Prepaid • {stats?.cod_orders_count ?? 0} COD
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-2xs lg:col-span-7">
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[#2563eb]">
                    <BarChart3 size={17} />
                    <span className="text-[14px] font-semibold">Last 7 Days Delivery Activity</span>
                  </div>
                  <span className="text-[12px] font-medium text-slate-500">
                    Active days: {stats?.active_days ?? 0}/7
                  </span>
                </div>

                <div className="grid h-36 grid-cols-7 items-end gap-3 px-2 pt-4">
                  {(stats?.weekly_bars || []).map((b, idx, arr) => {
                    const maxCount = Math.max(1, ...arr.map((x) => x.deliveries));
                    const heightPct =
                      b.deliveries > 0 ? Math.max(18, Math.round((b.deliveries / maxCount) * 100)) : 8;
                    const isToday = idx === arr.length - 1;
                    return (
                      <div key={b.date} className="flex h-full flex-col items-center justify-end gap-2">
                        <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                          {b.deliveries}
                        </span>
                        <div
                          className={`w-full max-w-[32px] rounded-xl transition-all ${
                            isToday && b.deliveries > 0
                              ? "bg-[#2563eb]"
                              : b.deliveries > 0
                              ? "bg-blue-400"
                              : "bg-slate-200"
                          }`}
                          style={{ height: `${heightPct}%` }}
                          title={`${b.day} (${b.date}): ${b.deliveries} deliveries`}
                        />
                        <span className="text-[11px] font-medium text-slate-400">{b.day}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-2xs lg:col-span-5">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                    <Wallet size={12} />
                    Today&apos;s Counter Settlement
                  </span>
                  <h3 className="mt-3 text-[16px] font-semibold text-slate-900">
                    COD Cash in Hand to Settle
                  </h3>
                  <p className="mt-1 text-[12.5px] text-slate-500">
                    Today&apos;s collected Cash-on-Delivery cash from completed deliveries pending counter handover.
                  </p>
                  <p className="mt-4 text-3xl sm:text-4xl font-semibold text-slate-900 tabular-nums">
                    {formatInr(stats?.cod_cash_in_hand_paise ?? 0)}
                  </p>
                </div>

                <div className="mt-6 space-y-2 border-t border-slate-100 pt-4 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-500">Delivered Today</span>
                    <span className="font-semibold text-slate-900">{stats?.delivered_today_count ?? 0}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-500">Assigned Active Orders</span>
                    <span className="font-semibold text-slate-900">{stats?.assigned_count ?? 0}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* TAB 4: PARTNER SETTINGS */}
        {activeTab === "settings" ? (
          <div className="mx-auto max-w-2xl space-y-5">
            <div className="rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-2xs">
              <div className="flex items-center gap-4">
                <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-[#2563eb] text-lg font-semibold text-white shadow-sm">
                  {driver?.name ? driver.name.slice(0, 2).toUpperCase() : "DR"}
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-lg font-semibold text-slate-900">{driver?.name}</h2>
                  <p className="text-[12.5px] text-slate-500">{driver?.phone || driver?.email}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#2563eb]">
                      <Store size={11} />
                      {driver?.store_name}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      <VehicleBadgeIcon vehicle={driverVehicleType} size={11} />
                      {driverVehicleType}
                      {driverVehicleNumber ? ` • ${driverVehicleNumber}` : ""}
                    </span>
                    {driver?.license_number ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                        DL: {driver.license_number}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleSaveSettings}
              className="space-y-4 rounded-[24px] border border-slate-200/80 bg-white p-6 shadow-2xs"
            >
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
                Vehicle &amp; Dispatch Profile
              </h3>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                    Vehicle Type
                  </label>
                  <select
                    value={vehicleTypeInput}
                    onChange={(e) => setVehicleTypeInput(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-[13px] font-semibold text-slate-900 outline-none focus:border-[#2563eb] focus:bg-white"
                  >
                    {DRIVER_VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                    Vehicle Registration / Plate Number
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={vehicleNumberInput}
                    onChange={(e) => setVehicleNumberInput(e.target.value.toUpperCase())}
                    placeholder="KA-01-AB-1234"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-[13px] font-semibold uppercase text-slate-900 outline-none focus:border-[#2563eb] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                  Driving License Number
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={licenseNumberInput}
                  onChange={(e) => setLicenseNumberInput(e.target.value.toUpperCase())}
                  placeholder="KA01-20220012345"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-[13px] font-semibold uppercase text-slate-900 outline-none focus:border-[#2563eb] focus:bg-white"
                />
              </div>
              <p className="-mt-2 text-[11.5px] text-slate-500">
                Your vehicle type and registration plate are displayed to customers on their live order tracking page.
              </p>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                  Dispatch Note
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Optional note for store dispatchers (e.g. Insulated bag, shift hours, preferred zone)..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-900 outline-none focus:border-[#2563eb] focus:bg-white"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-2xl bg-slate-50 p-4">
                <div>
                  <p className="text-[13px] font-semibold text-slate-900">
                    Instant Order Sound &amp; Push Alerts
                  </p>
                  <p className="text-[12px] text-slate-500">
                    Play alert chime and show notification when a customer places a delivery order
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={notifyNewOrderInput}
                  onChange={(e) => setNotifyNewOrderInput(e.target.checked)}
                  className="size-4 accent-[#2563eb]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-2xl bg-slate-50 p-4">
                <div>
                  <p className="text-[13px] font-semibold text-slate-900">
                    Share Phone Number with Customer
                  </p>
                  <p className="text-[12px] text-slate-500">
                    Show call button on customer live order tracking page
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={sharePhoneInput}
                  onChange={(e) => setSharePhoneInput(e.target.checked)}
                  className="size-4 accent-[#2563eb]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-2xl bg-slate-50 p-4">
                <div>
                  <p className="text-[13px] font-semibold text-slate-900">Customer Chat Alerts</p>
                  <p className="text-[12px] text-slate-500">
                    Alert when a shopper sends delivery instructions
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={notifyChatInput}
                  onChange={(e) => setNotifyChatInput(e.target.checked)}
                  className="size-4 accent-[#2563eb]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/80 bg-white p-4">
                <div>
                  <p className="text-[13px] font-semibold text-slate-900">Browser Push Alerts</p>
                  <p className="text-[12px] text-slate-500">
                    Status:{" "}
                    {notifPermission === "granted"
                      ? "Granted"
                      : notifPermission === "denied"
                      ? "Blocked in browser"
                      : "Not enabled yet"}
                  </p>
                </div>
                {notifPermission !== "granted" ? (
                  <button
                    type="button"
                    onClick={() => void handleEnableNotifications()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-50 px-3.5 text-[12px] font-semibold text-[#2563eb] hover:bg-blue-100 cursor-pointer"
                  >
                    <Bell size={14} />
                    Enable
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700">
                    <CheckCircle2 size={14} />
                    Active
                  </span>
                )}
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="flex h-11 w-full items-center justify-center rounded-2xl bg-[#2563eb] text-[13px] font-semibold text-white shadow-sm transition hover:bg-blue-700 cursor-pointer disabled:opacity-60"
              >
                {savingSettings ? "Saving Preferences..." : "Save Driver Preferences"}
              </button>
            </form>

            <div className="flex items-center justify-between rounded-[24px] border border-slate-200/80 bg-white p-5 shadow-2xs">
              <Link
                href="/online-store/delivery-map"
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft size={14} />
                Open Delivery Map
              </Link>
              <button
                type="button"
                onClick={() => void handleLogoutDriver()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-4 py-2 text-[12.5px] font-semibold text-rose-600 transition hover:bg-rose-100 cursor-pointer"
              >
                <LogOut size={14} />
                Sign Out Driver
              </button>
            </div>
          </div>
        ) : null}
      </main>

      {/* ==================================================================== */}
      {/*                INCOMING ONLINE ORDER OFFER POPUP OVERLAY             */}
      {/* ==================================================================== */}
      {incomingAlertOrder ? (
        <div className="fixed inset-0 z-50 flex flex-col justify-between bg-slate-900/55 p-4 backdrop-blur-sm sm:p-6">
          <div className="mx-auto flex w-full max-w-lg justify-end pt-2">
            <button
              type="button"
              onClick={() => void handleDeclineOffer(incomingAlertOrder)}
              className="rounded-full bg-white/95 px-5 py-2.5 text-[12.5px] font-semibold text-slate-900 shadow-lg backdrop-blur transition hover:bg-white cursor-pointer"
            >
              Skip for now
            </button>
          </div>

          <div className="mx-auto w-full max-w-lg space-y-5 rounded-[30px] border border-slate-100 bg-white p-6 shadow-2xl">
            <div className="mx-auto h-1.5 w-10 rounded-full bg-slate-200" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="space-y-1">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                    <span className="size-1.5 rounded-full bg-[#2563eb] animate-ping" />
                    New storefront delivery
                  </span>
                  <p className="text-[12px] font-semibold text-slate-500">
                    #{incomingAlertOrder.number}
                  </p>
                </div>
                <p className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
                  {formatInr(incomingAlertOrder.total_paise)}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                      isCodOrder(incomingAlertOrder)
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-emerald-200 bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    <Wallet size={11} />
                    {isCodOrder(incomingAlertOrder)
                      ? `Collect COD ${formatInr(getCodCollectPaise(incomingAlertOrder))}`
                      : "Prepaid"}
                  </span>
                  <span className="text-[12px] text-slate-500">
                    {incomingAlertOrder.items_count} items
                  </span>
                </div>
              </div>
              <div className="text-right">
                <p className="text-base font-semibold text-slate-900">
                  {incomingAlertOrder.distance_km !== null
                    ? `${incomingAlertOrder.distance_km} km`
                    : "Nearby"}
                </p>
                <p className="text-[12px] text-slate-500">
                  Deliver by {incomingAlertOrder.deliver_by_time}
                </p>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#2563eb]">
                  <Store size={15} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2563eb]">
                    Pickup
                  </p>
                  <p className="truncate text-[13.5px] font-semibold text-slate-900">
                    {incomingAlertOrder.store_name}
                  </p>
                  <p className="truncate text-[12px] text-slate-500">
                    {incomingAlertOrder.store_address}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-900">
                  <MapPin size={15} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Customer drop-off
                  </p>
                  <p className="text-[13.5px] font-semibold text-slate-900">
                    {incomingAlertOrder.customer_name}
                  </p>
                  <p className="text-[12px] leading-snug text-slate-600">
                    {[incomingAlertOrder.address, incomingAlertOrder.city, incomingAlertOrder.pincode]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={actionBusyId === incomingAlertOrder.id}
              onClick={() => void handleAcceptOrder(incomingAlertOrder)}
              className="flex h-13 w-full items-center justify-between rounded-full bg-[#2563eb] px-6 text-[15px] font-semibold text-white shadow-lg transition hover:bg-blue-700 cursor-pointer disabled:opacity-60"
            >
              <span className="w-8" />
              <span>Accept Delivery</span>
              <span className="flex size-8 items-center justify-center rounded-full border border-white/40 text-[12px] font-semibold tabular-nums">
                {offerCountdown}
              </span>
            </button>
          </div>
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/*                      CUSTOMER CHAT MODAL DRAWER                      */}
      {/* ==================================================================== */}
      {chatOrder ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 p-0 backdrop-blur-xs sm:items-center sm:p-4">
          <div className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900">
                  {chatOrder.customer_name}
                </h3>
                <p className="text-[12px] text-slate-500">Order #{chatOrder.number} delivery chat</p>
              </div>
              <button
                type="button"
                onClick={() => setChatOrder(null)}
                className="flex size-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto bg-slate-50 p-4 min-h-[260px]">
              {chatLoading && chatMessages.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-slate-400">
                  Loading messages...
                </div>
              ) : chatMessages.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-slate-400">
                  No messages yet. Share arrival updates with the customer below.
                </div>
              ) : (
                chatMessages.map((msg) => {
                  const isPartner = msg.sender === "partner";
                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isPartner ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-[13px] ${
                          isPartner
                            ? "bg-[#2563eb] text-white"
                            : "border border-slate-200 bg-white text-slate-800"
                        }`}
                      >
                        <p className="leading-snug">{msg.body}</p>
                        <p
                          className={`mt-1 text-[10px] ${
                            isPartner ? "text-blue-100" : "text-slate-400"
                          }`}
                        >
                          {msg.sender_name} ·{" "}
                          {new Date(msg.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleSendChatReply}
              className="flex items-center gap-2 border-t border-slate-100 bg-white p-3"
            >
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder="Type an update (e.g. At the gate)..."
                className="h-10 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-[13px] outline-none focus:border-[#2563eb] focus:bg-white"
              />
              <button
                type="submit"
                disabled={chatSending || !chatDraft.trim()}
                aria-label="Send message"
                title="Send message"
                className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#2563eb] text-white transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Send size={15} />
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/*                    OTP HANDOVER VERIFICATION MODAL                   */}
      {/* ==================================================================== */}
      {otpModalOrder ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-5 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-4 rounded-[28px] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold uppercase text-emerald-700">
                <ShieldCheck size={12} />
                Complete Handover
              </span>
              <button
                type="button"
                onClick={() => {
                  setOtpModalOrder(null);
                  setOtpError(null);
                  setCodCollectedConfirmed(false);
                }}
                className="flex size-7 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-slate-900">
                  Verify Order #{otpModalOrder.number}
                </h3>
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${
                    isCodOrder(otpModalOrder)
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                  }`}
                >
                  <Wallet size={10} />
                  {isCodOrder(otpModalOrder)
                    ? `Collect COD ${formatInr(getCodCollectPaise(otpModalOrder))}`
                    : "Prepaid"}
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-slate-500">
                Ask {otpModalOrder.customer_name} for their 6-digit delivery verification code.
              </p>

              {isCodOrder(otpModalOrder) ? (
                <div className="mt-3 space-y-2 rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-amber-900">
                    <span className="inline-flex items-center gap-1.5">
                      <Wallet size={13} />
                      COD Cash Collection Checklist
                    </span>
                    <span className="font-mono text-[13px] font-bold">
                      {formatInr(getCodCollectPaise(otpModalOrder))}
                    </span>
                  </div>
                  {(otpModalOrder.gift_card_discount_paise ?? 0) > 0 ? (
                    <p className="text-[11px] font-medium text-amber-900">
                      Order total {formatInr(otpModalOrder.total_paise)} − Gift Card{" "}
                      {formatInr(otpModalOrder.gift_card_discount_paise ?? 0)} ={" "}
                      {formatInr(getCodCollectPaise(otpModalOrder))} COD due.
                    </p>
                  ) : null}
                  <p className="text-[11.5px] leading-snug text-amber-800">
                    Verify exact cash or UPI payment before handing over items. Amount will be added to your COD cash-in-hand ledger.
                  </p>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-white/80 p-2.5 text-[12px] font-semibold text-amber-950">
                    <input
                      type="checkbox"
                      checked={codCollectedConfirmed}
                      onChange={(e) => setCodCollectedConfirmed(e.target.checked)}
                      className="mt-0.5 size-4 shrink-0 accent-amber-600"
                    />
                    <span>
                      I have collected {formatInr(getCodCollectPaise(otpModalOrder))} COD from {otpModalOrder.customer_name}
                    </span>
                  </label>
                </div>
              ) : null}
            </div>

            {otpError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700">
                {otpError}
              </div>
            ) : null}

            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpInput}
              onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ""))}
              placeholder="Enter 6-digit OTP"
              className="h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-center text-lg font-semibold tracking-[0.25em] text-slate-900 outline-none focus:border-[#2563eb] focus:bg-white"
            />

            <button
              type="button"
              disabled={
                actionBusyId === otpModalOrder.id ||
                otpInput.trim().length < 6 ||
                (isCodOrder(otpModalOrder) && !codCollectedConfirmed)
              }
              onClick={() =>
                void handleUpdateOrderStatus(otpModalOrder, "delivered", { otp: otpInput })
              }
              className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[#2563eb] text-[13px] font-semibold text-white shadow-md transition hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 size={15} />
              <span>
                {actionBusyId === otpModalOrder.id
                  ? "Completing Delivery..."
                  : "Confirm & Mark Delivered"}
              </span>
            </button>
          </div>
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/*                 MARK UNDELIVERABLE / FAILED MODAL                    */}
      {/* ==================================================================== */}
      {failModalOrder ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-5 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-[28px] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold uppercase text-rose-700">
                <AlertTriangle size={12} />
                Mark Undeliverable
              </span>
              <button
                type="button"
                onClick={() => {
                  setFailModalOrder(null);
                  setFailError(null);
                }}
                className="flex size-7 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div>
              <h3 className="text-lg font-semibold text-slate-900">
                Report Failed Delivery #{failModalOrder.number}
              </h3>
              <p className="mt-1 text-[12.5px] text-slate-500">
                Select a reason why {failModalOrder.customer_name}&apos;s order could not be delivered. Store dispatch will be notified immediately.
              </p>
            </div>

            {failError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700">
                {failError}
              </div>
            ) : null}

            <div className="space-y-2">
              {DELIVERY_FAILURE_REASONS.map((item) => {
                const selected = failReason === item.value;
                return (
                  <label
                    key={item.value}
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition ${
                      selected
                        ? "border-rose-400 bg-rose-50/70"
                        : "border-slate-200 bg-slate-50/60 hover:border-slate-300"
                    }`}
                  >
                    <input
                      type="radio"
                      name="delivery_fail_reason"
                      value={item.value}
                      checked={selected}
                      onChange={() => {
                        setFailReason(item.value);
                        if (failError) setFailError(null);
                      }}
                      className="mt-0.5 size-4 accent-rose-600"
                    />
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-slate-900">{item.label}</p>
                      <p className="text-[11.5px] text-slate-500">{item.desc}</p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-semibold text-slate-600">
                Additional Details (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={failExtraNote}
                onChange={(e) => setFailExtraNote(e.target.value)}
                placeholder="e.g. Called 3 times, security guard confirmed flat locked..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-900 outline-none focus:border-rose-400 focus:bg-white"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setFailModalOrder(null);
                  setFailError(null);
                }}
                className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[13px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusyId === failModalOrder.id || !failReason}
                onClick={() => {
                  const trimmedExtra = failExtraNote.trim();
                  const fullNote = trimmedExtra
                    ? `${failReason} — ${trimmedExtra}`
                    : failReason;
                  void handleUpdateOrderStatus(failModalOrder, "failed", {
                    reason: failReason,
                    note: fullNote,
                  });
                }}
                className="flex h-11 flex-[1.4] items-center justify-center gap-1.5 rounded-2xl bg-rose-600 text-[13px] font-semibold text-white shadow-md transition hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                <XCircle size={15} />
                <span>
                  {actionBusyId === failModalOrder.id ? "Submitting..." : "Confirm Failed Delivery"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Masked Branded Delivery Call Connecting Modal */}
      {maskedCallModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                  <Phone size={20} />
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                    <ShieldCheck size={11} />
                    Protected Company Line
                  </span>
                  <h3 className="mt-0.5 text-[15.5px] font-bold text-slate-900">
                    {maskedCallModal.brandName || "Company Delivery Line"}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMaskedCallModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <p className="text-[13px] leading-relaxed text-slate-600">
              {maskedCallModal.message ||
                "Connecting via Company Delivery Line — answer the incoming call to speak with the customer."}
            </p>

            {maskedCallModal.virtualNumber ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-center">
                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-700">
                  Order #{maskedCallModal.orderNumber} · Company Line
                </p>
                <p className="mt-1 font-mono text-base font-bold text-slate-900">
                  {maskedCallModal.virtualNumber}
                </p>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 pt-1">
              {maskedCallModal.virtualNumber ? (
                <a
                  href={`tel:${maskedCallModal.virtualNumber}`}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-[13px] font-semibold text-white shadow-sm hover:bg-emerald-700"
                >
                  <Phone size={14} />
                  <span>Dial Now</span>
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => setMaskedCallModal(null)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ==================================================================== */}
      {/*                   MOBILE BOTTOM NAVIGATION BAR                       */}
      {/* ==================================================================== */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 flex items-stretch justify-around border-t border-slate-200/80 bg-white/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
        {[
          {
            id: "map",
            label: "Navigate",
            badge: activeOrders.length,
            Icon: Navigation,
          },
          {
            id: "deliveries",
            label: "Orders",
            badge: incomingOffers.length + activeOrders.length,
            Icon: ShoppingBag,
          },
          {
            id: "stats",
            label: "Performance",
            badge: 0,
            Icon: BarChart3,
          },
          {
            id: "settings",
            label: "Profile",
            badge: 0,
            Icon: User,
          },
        ].map((item) => {
          const active = activeTab === item.id;
          const MIcon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id as typeof activeTab)}
              className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1.5 transition cursor-pointer ${
                active ? "text-[#2563eb]" : "text-slate-400 hover:text-slate-700"
              }`}
            >
              <span className="relative">
                <MIcon size={19} />
                {item.badge > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2563eb] px-1 text-[9.5px] font-semibold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate text-[10.5px] font-semibold">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
} from "lucide-react";
import type {
  FleetStopStatus,
  FleetTripStopDto,
  FleetVehicleDto,
  FleetVehicleStatus,
} from "./types";
import { getTelemetryBadgeInfo, isColdChainBreached } from "./telemetry-status";

export type FleetDispatchMapProps = {
  googleMapsApiKey: string | null;
  regionLabel: string;
  center: { lat: number; lng: number };
  vehicles: FleetVehicleDto[];
  selectedVehicleId: string | null;
  onSelectVehicle: (vehicleId: string) => void;
  showAllRoutes: boolean;
  onToggleAllRoutes: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  darkMode?: boolean;
};

export type LatLngLiteral = {
  lat: number;
  lng: number;
};

/**
 * Decodes a Google Directions / Encoded Polyline Algorithm string (1e5 precision)
 * into an array of latitude/longitude coordinates.
 */
export function decodePolyline(encoded: string): Array<{ lat: number; lng: number }> {
  if (!encoded || typeof encoded !== "string") return [];
  const points: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const len = encoded.length;

  while (index < len) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= len) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= len) return points;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    const decLat = lat / 1e5;
    const decLng = lng / 1e5;
    if (Number.isFinite(decLat) && Number.isFinite(decLng)) {
      points.push({ lat: decLat, lng: decLng });
    }
  }
  return points;
}

/* -------------------------------------------------------------------------- */
/* Minimal Local Google Maps TypeScript Declarations (No @types/google.maps)  */
/* -------------------------------------------------------------------------- */

type GMapTypeStyle = {
  featureType?: string;
  elementType?: string;
  stylers: Array<Record<string, string | number | boolean>>;
};

type GEventListener = {
  remove: () => void;
};

type GSize = unknown;
type GPoint = unknown;

type GLatLngBounds = {
  extend: (point: LatLngLiteral) => void;
  isEmpty: () => boolean;
};

type GMap = {
  setOptions: (options: Record<string, unknown>) => void;
  setCenter: (center: LatLngLiteral) => void;
  panTo: (center: LatLngLiteral) => void;
  getZoom: () => number | undefined;
  setZoom: (zoom: number) => void;
  fitBounds: (bounds: GLatLngBounds, padding?: number | Record<string, number>) => void;
  addListener: (eventName: string, handler: () => void) => GEventListener;
};

type GIcon = {
  url: string;
  scaledSize?: GSize;
  anchor?: GPoint;
};

type GMarker = {
  setMap: (map: GMap | null) => void;
  setPosition: (pos: LatLngLiteral) => void;
  setIcon: (icon: GIcon) => void;
  setZIndex: (zIndex: number) => void;
  setTitle: (title: string) => void;
  addListener: (eventName: string, handler: () => void) => GEventListener;
};

type GPolyline = {
  setMap: (map: GMap | null) => void;
};

type GGoogleMapsApi = {
  Map: new (el: HTMLElement, options: Record<string, unknown>) => GMap;
  Marker: new (options: Record<string, unknown>) => GMarker;
  Polyline: new (options: Record<string, unknown>) => GPolyline;
  LatLngBounds: new () => GLatLngBounds;
  Size: new (width: number, height: number) => GSize;
  Point: new (x: number, y: number) => GPoint;
  event?: {
    addListenerOnce?: (instance: unknown, eventName: string, handler: () => void) => void;
  };
};

type WindowWithGoogle = Window & {
  google?: {
    maps?: GGoogleMapsApi;
  };
  gm_authFailure?: () => void;
};

/* -------------------------------------------------------------------------- */
/* Clean Ultra-Minimal Google Map Styles (Light & Obsidian Dark)              */
/* -------------------------------------------------------------------------- */

const LIGHT_MAP_STYLES: GMapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#f3f5f8" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#64748b" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#ffffff" }, { weight: 2.5 }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.neighborhood", elementType: "labels.text.fill", stylers: [{ color: "#7c8ba1" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#e1f0e6" }] },
  { featureType: "poi.park", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#e2e8f0" }] },
  { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: "#ffffff" }] },
  { featureType: "road.arterial", elementType: "geometry.stroke", stylers: [{ color: "#dce3ed" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#f5f3ff" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#d4d0ec" }] },
  { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#94a3b8" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#d6eaf8" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#7ea8c7" }] },
];

const DARK_MAP_STYLES: GMapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#0d121b" }] },
  { elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8fa1b9" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#0a0f18" }, { weight: 2.5 }] },
  { featureType: "administrative.land_parcel", stylers: [{ visibility: "off" }] },
  { featureType: "administrative.locality", elementType: "labels.text.fill", stylers: [{ color: "#cbd5e1" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#0f201b" }] },
  { featureType: "poi.park", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#192231" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#0f172a" }] },
  { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: "#212d40" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#2b3650" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#3b4768" }] },
  { featureType: "road.local", elementType: "labels.text.fill", stylers: [{ color: "#64748b" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#081220" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#4b6b8d" }] },
];

/* -------------------------------------------------------------------------- */
/* Geometry, Route Splitting, and Angle Interpolation Helpers                 */
/* -------------------------------------------------------------------------- */

function isValidCoord(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
  );
}

function getVehicleCoords(vehicle: FleetVehicleDto): LatLngLiteral | null {
  if (isValidCoord(vehicle.last_lat, vehicle.last_lng)) {
    return { lat: vehicle.last_lat as number, lng: vehicle.last_lng as number };
  }
  const stops = vehicle.active_trip?.stops ?? [];
  const firstValidStop = stops.find((s) => isValidCoord(s.lat, s.lng));
  if (firstValidStop) {
    return { lat: firstValidStop.lat as number, lng: firstValidStop.lng as number };
  }
  return null;
}

function resolveVehicleRoutePath(vehicle: FleetVehicleDto): LatLngLiteral[] {
  const trip = vehicle.active_trip;
  if (!trip) return [];
  if (trip.route_polyline) {
    const decoded = decodePolyline(trip.route_polyline);
    if (decoded.length >= 2) return decoded;
  }
  const orderedStops = [...trip.stops]
    .sort((a, b) => a.sequence - b.sequence)
    .filter((s) => isValidCoord(s.lat, s.lng))
    .map((s) => ({ lat: s.lat as number, lng: s.lng as number }));

  if (orderedStops.length >= 2) return orderedStops;

  const vPos = getVehicleCoords(vehicle);
  if (vPos && orderedStops.length === 1) {
    return [vPos, orderedStops[0]];
  }
  return orderedStops;
}

function splitCompletedAndUpcoming(
  fullPath: LatLngLiteral[],
  vehicle: FleetVehicleDto,
  livePos: LatLngLiteral | null
): { completed: LatLngLiteral[]; upcoming: LatLngLiteral[] } {
  if (fullPath.length < 2) {
    return { completed: [], upcoming: fullPath };
  }

  let splitIndex = 0;

  if (livePos) {
    let bestDistSq = Infinity;
    for (let i = 0; i < fullPath.length; i++) {
      const dLat = fullPath[i].lat - livePos.lat;
      const dLng = fullPath[i].lng - livePos.lng;
      const distSq = dLat * dLat + dLng * dLng;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        splitIndex = i;
      }
    }
  } else if (vehicle.active_trip) {
    const pct = Math.max(0, Math.min(100, vehicle.active_trip.progress_pct || 0)) / 100;
    splitIndex = Math.round(pct * (fullPath.length - 1));
  }

  if (splitIndex <= 0) {
    return { completed: [], upcoming: fullPath };
  }
  if (splitIndex >= fullPath.length - 1) {
    return { completed: fullPath, upcoming: [] };
  }

  const anchorPoint = livePos ?? fullPath[splitIndex];
  const completed = [...fullPath.slice(0, splitIndex + 1), anchorPoint];
  const upcoming = [anchorPoint, ...fullPath.slice(splitIndex)];
  return { completed, upcoming };
}

function computeBearingDeg(from: LatLngLiteral, to: LatLngLiteral): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function resolveInitialHeading(vehicle: FleetVehicleDto, pos: LatLngLiteral): number {
  if (typeof vehicle.last_heading_deg === "number" && Number.isFinite(vehicle.last_heading_deg)) {
    return ((vehicle.last_heading_deg % 360) + 360) % 360;
  }
  const nextStop = vehicle.active_trip?.stops.find(
    (s) =>
      (s.status === "en_route" || s.status === "pending" || s.status === "delayed") &&
      isValidCoord(s.lat, s.lng)
  );
  if (nextStop) {
    return computeBearingDeg(pos, { lat: nextStop.lat as number, lng: nextStop.lng as number });
  }
  return 0;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/* -------------------------------------------------------------------------- */
/* Custom SVG Data-URI Builders (Retina Crisp Stop Pins & Rotating Markers)   */
/* -------------------------------------------------------------------------- */

function getStopVisualKind(stopStatus: FleetStopStatus): "completed" | "active" | "delayed" | "pending" {
  if (stopStatus === "completed" || stopStatus === "skipped") return "completed";
  if (stopStatus === "delayed") return "delayed";
  if (stopStatus === "en_route" || stopStatus === "arrived") return "active";
  return "pending";
}

function createStopPinIcon(
  sequence: number,
  stopStatus: FleetStopStatus,
  darkMode: boolean,
  mini = false
): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const kind = getStopVisualKind(stopStatus);
  const accent = darkMode ? "#8B5CF6" : "#6D28D9";
  const emerald = darkMode ? "#34D399" : "#10B981";
  const amber = darkMode ? "#F59E0B" : "#D97706";

  if (mini) {
    const fill =
      kind === "completed"
        ? emerald
        : kind === "delayed"
          ? amber
          : kind === "active"
            ? accent
            : darkMode
              ? "#0F172A"
              : "#FFFFFF";
    const stroke =
      kind === "pending" ? (darkMode ? "#94A3B8" : "#64748B") : "#FFFFFF";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14">
      <circle cx="7" cy="7" r="5" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
    </svg>`;
    return {
      url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
      width: 14,
      height: 14,
      anchorX: 7,
      anchorY: 7,
    };
  }

  const label = escapeXml(String(sequence));
  let body = "";

  if (kind === "completed") {
    body = `
      <circle cx="18" cy="18" r="11.5" fill="${emerald}" stroke="#FFFFFF" stroke-width="2.2"/>
      <text x="18" y="21.8" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="700" fill="#FFFFFF">${label}</text>
    `;
  } else if (kind === "active" || kind === "delayed") {
    const ringColor = kind === "delayed" ? amber : accent;
    const innerBg = darkMode ? "#111827" : "#FFFFFF";
    body = `
      <circle cx="18" cy="18" r="16" fill="${ringColor}" fill-opacity="0.22"/>
      <circle cx="18" cy="18" r="11.5" fill="${innerBg}" stroke="${ringColor}" stroke-width="2.8"/>
      <text x="18" y="21.8" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="700" fill="${ringColor}">${label}</text>
    `;
  } else {
    const bg = darkMode ? "#0F172A" : "#FFFFFF";
    const border = darkMode ? "#94A3B8" : "#475569";
    const text = darkMode ? "#F8FAFC" : "#0F172A";
    body = `
      <circle cx="18" cy="18" r="11" fill="${bg}" stroke="${border}" stroke-width="2"/>
      <text x="18" y="21.8" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="700" fill="${text}">${label}</text>
    `;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
    <defs>
      <filter id="sp" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#0F172A" flood-opacity="0.28"/>
      </filter>
    </defs>
    <g filter="url(#sp)">${body}</g>
  </svg>`;

  return {
    url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
    width: 36,
    height: 36,
    anchorX: 18,
    anchorY: 18,
  };
}

function getVehicleBadgeColor(status: FleetVehicleStatus, isSelected: boolean): string {
  if (status === "delayed") return "#D97706";
  if (status === "in_transit") return isSelected ? "#6D28D9" : "#2563EB";
  return "#475569";
}

function formatCapsuleText(vehicle: FleetVehicleDto): string {
  const speed = Math.round(vehicle.last_speed_kmh || 0);
  const tempSuffix =
    vehicle.is_cold_chain && typeof vehicle.last_temp_c === "number"
      ? ` · ${vehicle.last_temp_c.toFixed(1)}°C`
      : "";
  if (vehicle.status === "in_transit" || vehicle.status === "delayed") {
    return `${vehicle.code} · ${speed} km/h${tempSuffix}`;
  }
  if (vehicle.status === "maintenance") {
    return `${vehicle.code} · Maint.${tempSuffix}`;
  }
  return `${vehicle.code} · Idle${tempSuffix}`;
}

function createVehicleMarkerIcon(params: {
  status: FleetVehicleStatus;
  headingDeg: number;
  isSelected: boolean;
  isHovered: boolean;
  labelText: string;
  telemetryText?: string;
  telemetryDotHex?: string;
  coldChainBreached?: boolean;
}): { url: string; width: number; height: number; anchorX: number; anchorY: number } {
  const {
    status,
    headingDeg,
    isSelected,
    isHovered,
    labelText,
    telemetryText,
    telemetryDotHex = "#94A3B8",
    coldChainBreached = false,
  } = params;
  const isMoving = status === "in_transit" || status === "delayed";
  const circleFill = getVehicleBadgeColor(status, isSelected);
  const showCapsule = isSelected || isHovered;
  const roundedHeading = Math.round(headingDeg);
  const radius = isSelected ? 15.5 : 13.5;

  const width = showCapsule ? 228 : 52;
  const height = showCapsule ? 102 : 52;
  const cx = width / 2;
  const cy = showCapsule ? 74 : 26;

  const pulseHalo =
    isSelected && isMoving
      ? `
      <circle cx="${cx}" cy="${cy}" r="${radius + 3}" fill="${circleFill}" fill-opacity="0.28">
        <animate attributeName="r" values="${radius + 2};${radius + 12}" dur="1.7s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="0.5;0" dur="1.7s" repeatCount="indefinite"/>
      </circle>
      <circle cx="${cx}" cy="${cy}" r="${radius + 5}" fill="${circleFill}" fill-opacity="0.16"/>
    `
      : isSelected
        ? `<circle cx="${cx}" cy="${cy}" r="${radius + 5}" fill="${circleFill}" fill-opacity="0.22"/>`
        : "";

  const innerGlyph = isMoving
    ? `<g transform="translate(${cx}, ${cy}) rotate(${roundedHeading})">
        <path d="M0 -7.6 L5.8 6 L0 3 L-5.8 6 Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="0.6" stroke-linejoin="round"/>
      </g>`
    : `<g transform="translate(${cx - 7.5}, ${cy - 6.5})">
        <rect x="0.8" y="2.2" width="8.6" height="6.8" rx="1.2" fill="#FFFFFF"/>
        <path d="M9.8 4.4 H12.6 L14.4 6.6 V9 H9.8 Z" fill="#FFFFFF"/>
        <circle cx="3.8" cy="10.2" r="1.5" fill="#E2E8F0"/>
        <circle cx="11.8" cy="10.2" r="1.5" fill="#E2E8F0"/>
      </g>`;

  const statusDotColor = coldChainBreached
    ? "#F43F5E"
    : status === "in_transit"
      ? "#34D399"
      : status === "delayed"
        ? "#FBBF24"
        : "#94A3B8";
  const safeLabel = escapeXml(labelText);
  const safeTelemetry = escapeXml(telemetryText || "No GPS Yet");
  const longestLen = Math.max(labelText.length, (telemetryText || "No GPS Yet").length);
  const pillWidth = Math.min(220, Math.max(126, longestLen * 6.4 + 28));
  const pillX = cx - pillWidth / 2;

  const capsule = showCapsule
    ? `<g>
        <rect x="${pillX}" y="6" width="${pillWidth}" height="38" rx="11" fill="#0F172A" fill-opacity="0.95" stroke="${coldChainBreached ? "#F43F5E" : "#334155"}" stroke-width="${coldChainBreached ? "1.4" : "1"}"/>
        <path d="M${cx - 5} 44 L${cx} 49 L${cx + 5} 44 Z" fill="#0F172A" fill-opacity="0.95"/>
        <circle cx="${pillX + 12}" cy="18.5" r="3" fill="${statusDotColor}"/>
        <text x="${pillX + 20}" y="22" font-family="system-ui,-apple-system,sans-serif" font-size="11" font-weight="600" fill="#F8FAFC">${safeLabel}</text>
        <circle cx="${pillX + 12}" cy="33.5" r="2.6" fill="${telemetryDotHex}"/>
        <text x="${pillX + 20}" y="36.5" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#CBD5E1">${safeTelemetry}</text>
      </g>`
    : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <filter id="vm" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="2.5" stdDeviation="2.5" flood-color="#0F172A" flood-opacity="0.34"/>
      </filter>
    </defs>
    ${capsule}
    ${pulseHalo}
    <g filter="url(#vm)">
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${circleFill}" stroke="#FFFFFF" stroke-width="2.5"/>
      ${innerGlyph}
    </g>
  </svg>`;

  return {
    url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg),
    width,
    height,
    anchorX: cx,
    anchorY: cy,
  };
}

/* -------------------------------------------------------------------------- */
/* Animation Track Types                                                      */
/* -------------------------------------------------------------------------- */

type VehicleAnimTrack = {
  currentLat: number;
  currentLng: number;
  currentHeading: number;
  fromLat: number;
  fromLng: number;
  fromHeading: number;
  toLat: number;
  toLng: number;
  toHeading: number;
  startTime: number;
  durationMs: number;
  active: boolean;
  lastRenderedHeading: number;
};

const ANIMATION_DURATION_MS = 1200;

/* -------------------------------------------------------------------------- */
/* FleetDispatchMap Component                                                 */
/* -------------------------------------------------------------------------- */

export function FleetDispatchMap({
  googleMapsApiKey,
  regionLabel,
  center,
  vehicles,
  selectedVehicleId,
  onSelectVehicle,
  showAllRoutes,
  onToggleAllRoutes,
  isFullscreen = false,
  onToggleFullscreen,
  darkMode,
}: FleetDispatchMapProps) {
  const rawId = useId();
  const mapUid = `fm${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapCanvasRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<GMap | null>(null);
  const vehicleMarkersRef = useRef<Map<string, GMarker>>(new Map());
  const stopMarkersRef = useRef<GMarker[]>([]);
  const polylinesRef = useRef<GPolyline[]>([]);
  const animTracksRef = useRef<Map<string, VehicleAnimTrack>>(new Map());
  const rafRef = useRef<number | null>(null);
  const vehiclesByIdRef = useRef<Map<string, FleetVehicleDto>>(new Map());
  const lastFocusedVehicleIdRef = useRef<string | null>(null);
  const hasInitialFitRef = useRef<boolean>(false);

  const [detectedDarkMode, setDetectedDarkMode] = useState(false);
  const [googleReady, setGoogleReady] = useState(false);
  const [googleAuthFailed, setGoogleAuthFailed] = useState(false);
  const [hoveredVehicleId, setHoveredVehicleId] = useState<string | null>(null);
  const [localFullscreen, setLocalFullscreen] = useState(false);

  // Interactive state for Vector Grid Live Map Fallback
  const [vectorZoom, setVectorZoom] = useState(1);
  const [vectorPan, setVectorPan] = useState({ dx: 0, dy: 0 });
  const dragStateRef = useRef<{ dragging: boolean; lastX: number; lastY: number }>({
    dragging: false,
    lastX: 0,
    lastY: 0,
  });
  const [vectorAnimatedPos, setVectorAnimatedPos] = useState<
    Record<string, { lat: number; lng: number; heading: number }>
  >({});

  const effectiveDarkMode = darkMode ?? detectedDarkMode;
  const effectiveFullscreen = onToggleFullscreen ? isFullscreen : localFullscreen;
  const trimmedApiKey = googleMapsApiKey?.trim() || "";
  const useRealGoogleMap = Boolean(trimmedApiKey) && googleReady && !googleAuthFailed;

  // Keep refs synced for RAF & Google Maps listener callbacks
  const selectedIdRef = useRef<string | null>(selectedVehicleId);
  const hoveredIdRef = useRef<string | null>(hoveredVehicleId);
  const useRealMapRef = useRef<boolean>(useRealGoogleMap);
  const onSelectVehicleRef = useRef(onSelectVehicle);

  selectedIdRef.current = selectedVehicleId;
  hoveredIdRef.current = hoveredVehicleId;
  useRealMapRef.current = useRealGoogleMap;
  onSelectVehicleRef.current = onSelectVehicle;

  // Auto-detect SelfX dark theme attribute when darkMode prop is omitted
  useEffect(() => {
    if (typeof document === "undefined" || darkMode !== undefined) return;
    const checkTheme = () => {
      const root = document.documentElement;
      setDetectedDarkMode(
        root.getAttribute("data-theme") === "dark" || root.classList.contains("dark")
      );
    };
    checkTheme();
    const observer = new MutationObserver(checkTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "class"],
    });
    return () => observer.disconnect();
  }, [darkMode]);

  // Index vehicles for quick access inside animation & event handlers
  useEffect(() => {
    const map = new Map<string, FleetVehicleDto>();
    for (const v of vehicles) {
      map.set(v.id, v);
    }
    vehiclesByIdRef.current = map;
  }, [vehicles]);

  // Safely load Google Maps JS API once (reusing any already-loaded script)
  useEffect(() => {
    if (!trimmedApiKey) {
      setGoogleReady(false);
      setGoogleAuthFailed(false);
      return;
    }
    if (typeof window === "undefined") return;

    const win = window as WindowWithGoogle;
    const prevAuthFailure = win.gm_authFailure;
    win.gm_authFailure = () => {
      setGoogleAuthFailed(true);
      setGoogleReady(false);
      prevAuthFailure?.();
    };

    if (win.google?.maps?.Map) {
      setGoogleAuthFailed(false);
      setGoogleReady(true);
      return () => {
        win.gm_authFailure = prevAuthFailure;
      };
    }

    const onLoaded = () => {
      if ((window as WindowWithGoogle).google?.maps?.Map) {
        setGoogleAuthFailed(false);
        setGoogleReady(true);
      }
    };
    const onError = () => {
      setGoogleAuthFailed(true);
      setGoogleReady(false);
    };

    const existingScript = document.querySelector(
      'script[src*="maps.googleapis.com/maps/api/js"]'
    ) as HTMLScriptElement | null;

    if (existingScript) {
      existingScript.addEventListener("load", onLoaded);
      existingScript.addEventListener("error", onError);
      // In case the script finished loading just before listeners attached
      if (win.google?.maps?.Map) onLoaded();
      return () => {
        existingScript.removeEventListener("load", onLoaded);
        existingScript.removeEventListener("error", onError);
        win.gm_authFailure = prevAuthFailure;
      };
    }

    const script = document.createElement("script");
    script.id = "selfx-fleet-google-maps-script";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(trimmedApiKey)}&libraries=geometry`;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", onLoaded);
    script.addEventListener("error", onError);
    document.head.appendChild(script);

    return () => {
      script.removeEventListener("load", onLoaded);
      script.removeEventListener("error", onError);
      win.gm_authFailure = prevAuthFailure;
    };
  }, [trimmedApiKey]);

  // Initialize Google Map instance once ready
  useEffect(() => {
    if (!useRealGoogleMap || !mapCanvasRef.current) return;
    if (mapInstanceRef.current) return;

    const gMaps = (window as WindowWithGoogle).google?.maps;
    if (!gMaps) return;

    const safeCenter = isValidCoord(center.lat, center.lng)
      ? center
      : { lat: 12.9716, lng: 77.5946 };

    const map = new gMaps.Map(mapCanvasRef.current, {
      center: safeCenter,
      zoom: 12,
      disableDefaultUI: true,
      clickableIcons: false,
      gestureHandling: "greedy",
      backgroundColor: effectiveDarkMode ? "#0d121b" : "#f3f5f8",
      styles: effectiveDarkMode ? DARK_MAP_STYLES : LIGHT_MAP_STYLES,
    });

    mapInstanceRef.current = map;

    return () => {
      for (const marker of vehicleMarkersRef.current.values()) {
        marker.setMap(null);
      }
      vehicleMarkersRef.current.clear();
      for (const sm of stopMarkersRef.current) sm.setMap(null);
      stopMarkersRef.current = [];
      for (const pl of polylinesRef.current) pl.setMap(null);
      polylinesRef.current = [];
      mapInstanceRef.current = null;
      hasInitialFitRef.current = false;
    };
    // Intentionally initialize once per real-map mount; styles/center handled by dedicated effects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useRealGoogleMap]);

  // Live theme switching for Google Maps styles
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    map.setOptions({
      backgroundColor: effectiveDarkMode ? "#0d121b" : "#f3f5f8",
      styles: effectiveDarkMode ? DARK_MAP_STYLES : LIGHT_MAP_STYLES,
    });
  }, [effectiveDarkMode, useRealGoogleMap]);

  // Helper to apply marker icon to a Google Maps marker
  const applyGoogleMarkerAppearance = useCallback(
    (vehicle: FleetVehicleDto, headingDeg: number, marker: GMarker) => {
      const gMaps = (window as WindowWithGoogle).google?.maps;
      if (!gMaps) return;
      const isSelected = selectedIdRef.current === vehicle.id;
      const isHovered = hoveredIdRef.current === vehicle.id;
      const telemetryBadge = getTelemetryBadgeInfo(vehicle);
      const iconSpec = createVehicleMarkerIcon({
        status: vehicle.status,
        headingDeg,
        isSelected,
        isHovered,
        labelText: formatCapsuleText(vehicle),
        telemetryText: telemetryBadge.label,
        telemetryDotHex: telemetryBadge.dotHex,
        coldChainBreached: isColdChainBreached(vehicle),
      });
      marker.setIcon({
        url: iconSpec.url,
        scaledSize: new gMaps.Size(iconSpec.width, iconSpec.height),
        anchor: new gMaps.Point(iconSpec.anchorX, iconSpec.anchorY),
      });
      marker.setZIndex(isSelected ? 300 : isHovered ? 250 : vehicle.status === "delayed" ? 150 : 120);
      marker.setTitle(`${vehicle.code} · ${vehicle.name}`);
    },
    []
  );

  // Sync Google Maps markers (create/remove without flicker) + start 60fps lerp tracks
  useEffect(() => {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const tracks = animTracksRef.current;
    const seenIds = new Set<string>();
    let needsAnimation = false;

    for (const vehicle of vehicles) {
      const target = getVehicleCoords(vehicle);
      if (!target) continue;
      seenIds.add(vehicle.id);

      const existing = tracks.get(vehicle.id);
      if (!existing) {
        const heading = resolveInitialHeading(vehicle, target);
        tracks.set(vehicle.id, {
          currentLat: target.lat,
          currentLng: target.lng,
          currentHeading: heading,
          fromLat: target.lat,
          fromLng: target.lng,
          fromHeading: heading,
          toLat: target.lat,
          toLng: target.lng,
          toHeading: heading,
          startTime: now,
          durationMs: ANIMATION_DURATION_MS,
          active: false,
          lastRenderedHeading: heading,
        });
      } else {
        const moved =
          Math.abs(target.lat - existing.toLat) > 1e-7 ||
          Math.abs(target.lng - existing.toLng) > 1e-7;

        const targetHeading =
          typeof vehicle.last_heading_deg === "number" && Number.isFinite(vehicle.last_heading_deg)
            ? ((vehicle.last_heading_deg % 360) + 360) % 360
            : moved
              ? computeBearingDeg(
                  { lat: existing.currentLat, lng: existing.currentLng },
                  target
                )
              : existing.toHeading;

        const rotated = Math.abs(shortestAngleDelta(existing.toHeading, targetHeading)) > 0.5;

        if (moved || rotated) {
          existing.fromLat = existing.currentLat;
          existing.fromLng = existing.currentLng;
          existing.fromHeading = existing.currentHeading;
          existing.toLat = target.lat;
          existing.toLng = target.lng;
          existing.toHeading = targetHeading;
          existing.startTime = now;
          existing.durationMs = ANIMATION_DURATION_MS;
          existing.active = true;
          needsAnimation = true;
        }
      }
    }

    // Remove stale tracks
    for (const id of Array.from(tracks.keys())) {
      if (!seenIds.has(id)) {
        tracks.delete(id);
      }
    }

    // Snapshot initial positions for vector fallback
    const initialSnapshot: Record<string, { lat: number; lng: number; heading: number }> = {};
    for (const [id, tr] of tracks.entries()) {
      initialSnapshot[id] = {
        lat: tr.currentLat,
        lng: tr.currentLng,
        heading: tr.currentHeading,
      };
    }
    setVectorAnimatedPos(initialSnapshot);

    // Sync Google Map markers cleanly in-place
    const map = mapInstanceRef.current;
    const gMaps = (window as WindowWithGoogle).google?.maps;
    if (useRealGoogleMap && map && gMaps) {
      const markerMap = vehicleMarkersRef.current;

      // Remove markers for vehicles no longer present
      for (const [id, marker] of Array.from(markerMap.entries())) {
        if (!seenIds.has(id)) {
          marker.setMap(null);
          markerMap.delete(id);
        }
      }

      // Create or refresh markers
      for (const vehicle of vehicles) {
        const track = tracks.get(vehicle.id);
        if (!track) continue;
        let marker = markerMap.get(vehicle.id);
        if (!marker) {
          marker = new gMaps.Marker({
            position: { lat: track.currentLat, lng: track.currentLng },
            map,
            optimized: false,
          });
          const vId = vehicle.id;
          marker.addListener("click", () => {
            onSelectVehicleRef.current(vId);
          });
          marker.addListener("mouseover", () => {
            setHoveredVehicleId(vId);
          });
          marker.addListener("mouseout", () => {
            setHoveredVehicleId((prev) => (prev === vId ? null : prev));
          });
          markerMap.set(vehicle.id, marker);
        }
        applyGoogleMarkerAppearance(vehicle, track.currentHeading, marker);
        track.lastRenderedHeading = track.currentHeading;
      }
    }

    // Start 60fps RAF loop if any vehicle needs smooth interpolation
    if (needsAnimation && rafRef.current === null) {
      const tick = (frameTime: number) => {
        let anyActive = false;
        const nextVectorSnapshot: Record<string, { lat: number; lng: number; heading: number }> = {};

        for (const [id, track] of animTracksRef.current.entries()) {
          if (track.active) {
            const elapsed = Math.max(0, frameTime - track.startTime);
            const rawT = Math.min(1, elapsed / track.durationMs);
            const eased = easeOutCubic(rawT);

            track.currentLat = track.fromLat + (track.toLat - track.fromLat) * eased;
            track.currentLng = track.fromLng + (track.toLng - track.fromLng) * eased;
            const deltaAngle = shortestAngleDelta(track.fromHeading, track.toHeading);
            track.currentHeading = (track.fromHeading + deltaAngle * eased + 360) % 360;

            if (rawT >= 1) {
              track.currentLat = track.toLat;
              track.currentLng = track.toLng;
              track.currentHeading = track.toHeading;
              track.active = false;
            } else {
              anyActive = true;
            }

            if (useRealMapRef.current) {
              const marker = vehicleMarkersRef.current.get(id);
              const vehicle = vehiclesByIdRef.current.get(id);
              if (marker && vehicle) {
                marker.setPosition({ lat: track.currentLat, lng: track.currentLng });
                const isMoving = vehicle.status === "in_transit" || vehicle.status === "delayed";
                if (
                  isMoving &&
                  Math.abs(shortestAngleDelta(track.lastRenderedHeading, track.currentHeading)) >= 1.5
                ) {
                  applyGoogleMarkerAppearance(vehicle, track.currentHeading, marker);
                  track.lastRenderedHeading = track.currentHeading;
                }
              }
            }
          }

          if (!useRealMapRef.current) {
            nextVectorSnapshot[id] = {
              lat: track.currentLat,
              lng: track.currentLng,
              heading: track.currentHeading,
            };
          }
        }

        if (!useRealMapRef.current) {
          setVectorAnimatedPos(nextVectorSnapshot);
        }

        if (anyActive) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    }
  }, [vehicles, useRealGoogleMap, applyGoogleMarkerAppearance]);

  // Cancel RAF cleanly on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Re-style Google Map vehicle markers immediately on selection or hover change
  useEffect(() => {
    if (!useRealGoogleMap) return;
    for (const [id, marker] of vehicleMarkersRef.current.entries()) {
      const vehicle = vehiclesByIdRef.current.get(id);
      const track = animTracksRef.current.get(id);
      if (vehicle && track) {
        applyGoogleMarkerAppearance(vehicle, track.currentHeading, marker);
      }
    }
  }, [selectedVehicleId, hoveredVehicleId, useRealGoogleMap, applyGoogleMarkerAppearance]);

  // Render Route Polylines & Numbered Stop Pins on Google Maps
  useEffect(() => {
    const map = mapInstanceRef.current;
    const gMaps = (window as WindowWithGoogle).google?.maps;
    if (!useRealGoogleMap || !map || !gMaps) return;

    // Clear previous polylines and stop markers
    for (const pl of polylinesRef.current) pl.setMap(null);
    polylinesRef.current = [];
    for (const sm of stopMarkersRef.current) sm.setMap(null);
    stopMarkersRef.current = [];

    const activeSelectedVehicle =
      vehicles.find((v) => v.id === selectedVehicleId) ??
      vehicles.find((v) => v.active_trip !== null) ??
      null;

    const vehiclesToDraw = showAllRoutes
      ? vehicles.filter((v) => v.active_trip !== null)
      : activeSelectedVehicle && activeSelectedVehicle.active_trip
        ? [activeSelectedVehicle]
        : [];

    const purpleAccent = effectiveDarkMode ? "#8B5CF6" : "#6D28D9";
    const amberAccent = effectiveDarkMode ? "#F59E0B" : "#D97706";
    const completedColor = effectiveDarkMode ? "#34D399" : "#10B981";

    for (const vehicle of vehiclesToDraw) {
      const isSelected = activeSelectedVehicle?.id === vehicle.id;
      const fullPath = resolveVehicleRoutePath(vehicle);
      if (fullPath.length < 2) continue;

      const track = animTracksRef.current.get(vehicle.id);
      const livePos = track
        ? { lat: track.currentLat, lng: track.currentLng }
        : getVehicleCoords(vehicle);

      const isDelayed =
        vehicle.status === "delayed" || vehicle.active_trip?.status === "delayed";

      if (isSelected || !showAllRoutes) {
        const { completed, upcoming } = splitCompletedAndUpcoming(fullPath, vehicle, livePos);
        const upcomingStroke = isDelayed ? amberAccent : purpleAccent;

        if (completed.length >= 2) {
          const completedLine = new gMaps.Polyline({
            path: completed,
            geodesic: true,
            strokeColor: completedColor,
            strokeOpacity: 0.78,
            strokeWeight: 4.5,
            zIndex: 45,
            map,
          });
          polylinesRef.current.push(completedLine);
        }

        if (upcoming.length >= 2) {
          // Soft translucent solid base under dashed directional overlay
          const baseUnderlay = new gMaps.Polyline({
            path: upcoming,
            geodesic: true,
            strokeColor: upcomingStroke,
            strokeOpacity: 0.24,
            strokeWeight: 5.5,
            zIndex: 46,
            map,
          });
          polylinesRef.current.push(baseUnderlay);

          // Crisp directional dashed upcoming route
          const dashedUpcoming = new gMaps.Polyline({
            path: upcoming,
            geodesic: true,
            strokeOpacity: 0,
            zIndex: 48,
            icons: [
              {
                icon: {
                  path: "M 0,-1 0,1",
                  strokeOpacity: 0.96,
                  strokeColor: upcomingStroke,
                  strokeWeight: 3.6,
                  scale: 3.2,
                },
                offset: "0",
                repeat: "14px",
              },
            ],
            map,
          });
          polylinesRef.current.push(dashedUpcoming);
        }
      } else {
        // Non-selected active fleet routes when "All routes" is enabled (soft 55% opacity)
        const secondaryColor = isDelayed
          ? amberAccent
          : vehicle.color_hex?.trim() || purpleAccent;
        const secondaryLine = new gMaps.Polyline({
          path: fullPath,
          geodesic: true,
          strokeColor: secondaryColor,
          strokeOpacity: 0.55,
          strokeWeight: 3.5,
          zIndex: 25,
          map,
        });
        polylinesRef.current.push(secondaryLine);
      }

      // Render numbered circular stop pins
      const stops = [...(vehicle.active_trip?.stops ?? [])].sort(
        (a, b) => a.sequence - b.sequence
      );
      for (const stop of stops) {
        if (!isValidCoord(stop.lat, stop.lng)) continue;
        const isMini = showAllRoutes && !isSelected;
        const pinSpec = createStopPinIcon(stop.sequence, stop.status, effectiveDarkMode, isMini);
        const stopMarker = new gMaps.Marker({
          position: { lat: stop.lat as number, lng: stop.lng as number },
          map,
          title: `Stop #${stop.sequence} · ${stop.label}${stop.address ? ` — ${stop.address}` : ""}`,
          zIndex: isSelected ? 110 : 60,
          icon: {
            url: pinSpec.url,
            scaledSize: new gMaps.Size(pinSpec.width, pinSpec.height),
            anchor: new gMaps.Point(pinSpec.anchorX, pinSpec.anchorY),
          },
        });
        const vId = vehicle.id;
        stopMarker.addListener("click", () => onSelectVehicleRef.current(vId));
        stopMarkersRef.current.push(stopMarker);
      }
    }
  }, [vehicles, selectedVehicleId, showAllRoutes, effectiveDarkMode, useRealGoogleMap]);

  // Helper to smoothly focus camera on a vehicle or full fleet
  const focusGoogleCamera = useCallback(
    (targetVehicleId: string | null, fitAllFallback = false) => {
      const map = mapInstanceRef.current;
      const gMaps = (window as WindowWithGoogle).google?.maps;
      if (!map || !gMaps) return;

      const clampMaxZoom = () => {
        if (gMaps.event?.addListenerOnce) {
          gMaps.event.addListenerOnce(map, "idle", () => {
            const z = map.getZoom();
            if (typeof z === "number" && z > 15) {
              map.setZoom(15);
            }
          });
        }
      };

      const targetVehicle = targetVehicleId
        ? vehicles.find((v) => v.id === targetVehicleId)
        : null;

      if (targetVehicle && !fitAllFallback) {
        const bounds = new gMaps.LatLngBounds();
        let pointCount = 0;

        const vCoords = getVehicleCoords(targetVehicle);
        if (vCoords) {
          bounds.extend(vCoords);
          pointCount++;
        }

        const routePts = resolveVehicleRoutePath(targetVehicle);
        for (const pt of routePts) {
          bounds.extend(pt);
          pointCount++;
        }

        for (const stop of targetVehicle.active_trip?.stops ?? []) {
          if (isValidCoord(stop.lat, stop.lng)) {
            bounds.extend({ lat: stop.lat as number, lng: stop.lng as number });
            pointCount++;
          }
        }

        if (pointCount >= 2 && !bounds.isEmpty()) {
          map.fitBounds(bounds, { top: 76, right: 76, bottom: 68, left: 76 });
          clampMaxZoom();
          return;
        }
        if (vCoords) {
          map.panTo(vCoords);
          const currentZ = map.getZoom();
          if (typeof currentZ === "number" && currentZ < 13) {
            map.setZoom(14);
          }
          return;
        }
      }

      // Fit all fleet vehicles
      const allBounds = new gMaps.LatLngBounds();
      let count = 0;
      for (const v of vehicles) {
        const c = getVehicleCoords(v);
        if (c) {
          allBounds.extend(c);
          count++;
        }
      }
      if (count >= 2 && !allBounds.isEmpty()) {
        map.fitBounds(allBounds, { top: 76, right: 76, bottom: 68, left: 76 });
        clampMaxZoom();
      } else if (count === 1) {
        const only = vehicles.map(getVehicleCoords).find(Boolean);
        if (only) {
          map.panTo(only);
          map.setZoom(13);
        }
      } else if (isValidCoord(center.lat, center.lng)) {
        map.panTo(center);
        map.setZoom(12);
      }
    },
    [vehicles, center]
  );

  // Smooth panTo / fitBounds whenever selectedVehicleId changes (or on first map mount)
  useEffect(() => {
    if (!useRealGoogleMap || !mapInstanceRef.current) return;

    if (!hasInitialFitRef.current && vehicles.length > 0) {
      hasInitialFitRef.current = true;
      lastFocusedVehicleIdRef.current = selectedVehicleId;
      focusGoogleCamera(selectedVehicleId, !selectedVehicleId || showAllRoutes);
      return;
    }

    if (selectedVehicleId !== lastFocusedVehicleIdRef.current) {
      lastFocusedVehicleIdRef.current = selectedVehicleId;
      if (selectedVehicleId) {
        focusGoogleCamera(selectedVehicleId, false);
      }
    }
  }, [selectedVehicleId, vehicles.length, useRealGoogleMap, showAllRoutes, focusGoogleCamera]);

  /* ------------------------------------------------------------------------ */
  /* Map Floating Control Actions (Shared between Google Maps & Vector View)  */
  /* ------------------------------------------------------------------------ */

  const handleRecenter = useCallback(() => {
    if (useRealGoogleMap) {
      focusGoogleCamera(selectedVehicleId, showAllRoutes && !selectedVehicleId);
    } else {
      setVectorZoom(1);
      setVectorPan({ dx: 0, dy: 0 });
    }
  }, [useRealGoogleMap, focusGoogleCamera, selectedVehicleId, showAllRoutes]);

  const handleZoomIn = useCallback(() => {
    if (useRealGoogleMap && mapInstanceRef.current) {
      const current = mapInstanceRef.current.getZoom() ?? 12;
      mapInstanceRef.current.setZoom(Math.min(19, current + 1));
    } else {
      setVectorZoom((z) => Math.min(3.5, Number((z * 1.25).toFixed(2))));
    }
  }, [useRealGoogleMap]);

  const handleZoomOut = useCallback(() => {
    if (useRealGoogleMap && mapInstanceRef.current) {
      const current = mapInstanceRef.current.getZoom() ?? 12;
      mapInstanceRef.current.setZoom(Math.max(4, current - 1));
    } else {
      setVectorZoom((z) => Math.max(0.6, Number((z / 1.25).toFixed(2))));
    }
  }, [useRealGoogleMap]);

  const handleToggleFullscreen = useCallback(() => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
      return;
    }
    const el = containerRef.current;
    if (!el || typeof document === "undefined") return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen?.().then(() => setLocalFullscreen(true)).catch(() => {
        setLocalFullscreen((v) => !v);
      });
    } else {
      void document.exitFullscreen?.().then(() => setLocalFullscreen(false)).catch(() => {
        setLocalFullscreen(false);
      });
    }
  }, [onToggleFullscreen]);

  useEffect(() => {
    if (onToggleFullscreen || typeof document === "undefined") return;
    const onFsChange = () => {
      setLocalFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [onToggleFullscreen]);

  /* ------------------------------------------------------------------------ */
  /* Interactive Vector Grid Live Map Fallback Projection & Rendering Data    */
  /* ------------------------------------------------------------------------ */

  const vectorProjection = useMemo(() => {
    const VW = 1000;
    const VH = 620;
    const padX = 110;
    const padY = 95;

    const allPoints: LatLngLiteral[] = [];
    for (const v of vehicles) {
      const c = getVehicleCoords(v);
      if (c) allPoints.push(c);
      const pts = resolveVehicleRoutePath(v);
      for (const pt of pts) allPoints.push(pt);
      for (const st of v.active_trip?.stops ?? []) {
        if (isValidCoord(st.lat, st.lng)) {
          allPoints.push({ lat: st.lat as number, lng: st.lng as number });
        }
      }
    }

    if (allPoints.length === 0) {
      const fallbackCenter = isValidCoord(center.lat, center.lng)
        ? center
        : { lat: 12.9716, lng: 77.5946 };
      allPoints.push(
        { lat: fallbackCenter.lat - 0.03, lng: fallbackCenter.lng - 0.04 },
        { lat: fallbackCenter.lat + 0.03, lng: fallbackCenter.lng + 0.04 }
      );
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const p of allPoints) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }

    const midLat = (minLat + maxLat) / 2;
    const midLng = (minLng + maxLng) / 2;
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));

    const spanLat = Math.max(0.018, maxLat - minLat);
    const spanLng = Math.max(0.022, (maxLng - minLng) * cosLat);

    const usableW = VW - padX * 2;
    const usableH = VH - padY * 2;
    const baseScale = Math.min(usableW / spanLng, usableH / spanLat);

    const project = (lat: number, lng: number) => {
      const rawX = (lng - midLng) * cosLat * baseScale;
      const rawY = -(lat - midLat) * baseScale;
      return {
        x: VW / 2 + rawX * vectorZoom + vectorPan.dx,
        y: VH / 2 + rawY * vectorZoom + vectorPan.dy,
      };
    };

    return { VW, VH, project };
  }, [vehicles, center, vectorZoom, vectorPan]);

  const activeSelectedVehicle = useMemo(
    () =>
      vehicles.find((v) => v.id === selectedVehicleId) ??
      vehicles.find((v) => v.active_trip !== null) ??
      null,
    [vehicles, selectedVehicleId]
  );

  const vectorRoutes = useMemo(() => {
    const list = showAllRoutes
      ? vehicles.filter((v) => v.active_trip !== null)
      : activeSelectedVehicle && activeSelectedVehicle.active_trip
        ? [activeSelectedVehicle]
        : [];

    return list.map((vehicle) => {
      const isSelected = activeSelectedVehicle?.id === vehicle.id;
      const fullPath = resolveVehicleRoutePath(vehicle);
      const animated = vectorAnimatedPos[vehicle.id];
      const livePos = animated
        ? { lat: animated.lat, lng: animated.lng }
        : getVehicleCoords(vehicle);
      const { completed, upcoming } = splitCompletedAndUpcoming(fullPath, vehicle, livePos);
      const stops: FleetTripStopDto[] = [...(vehicle.active_trip?.stops ?? [])].sort(
        (a, b) => a.sequence - b.sequence
      );
      const isDelayed =
        vehicle.status === "delayed" || vehicle.active_trip?.status === "delayed";

      return {
        vehicle,
        isSelected,
        isDelayed,
        fullPath,
        completed,
        upcoming,
        stops,
      };
    });
  }, [vehicles, showAllRoutes, activeSelectedVehicle, vectorAnimatedPos]);

  const toSvgPoints = useCallback(
    (pts: LatLngLiteral[]) =>
      pts
        .map((p) => {
          const { x, y } = vectorProjection.project(p.lat, p.lng);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" "),
    [vectorProjection]
  );

  const liveCount = useMemo(
    () => vehicles.filter((v) => v.status === "in_transit" || v.status === "delayed").length,
    [vehicles]
  );

  const showFallbackBanner = !useRealGoogleMap;
  const topControlOffsetClass = showFallbackBanner ? "top-12 sm:top-11" : "top-3.5";

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden select-none ${
        effectiveDarkMode ? "bg-[#0d121b]" : "bg-[#f3f5f8]"
      }`}
    >
      {/* Subtle Top Banner when Google Maps API key is not configured or failed */}
      {showFallbackBanner && (
        <div
          className={`absolute inset-x-0 top-0 z-30 flex items-center justify-center gap-2 border-b px-3 py-1.5 text-[11px] font-medium backdrop-blur-md ${
            effectiveDarkMode
              ? "border-violet-500/25 bg-[#121628]/90 text-slate-200"
              : "border-violet-200/80 bg-violet-50/92 text-slate-700"
          }`}
        >
          <Info className="h-3.5 w-3.5 shrink-0 text-[#6D28D9] dark:text-violet-400" />
          <span className="truncate">
            Live Google Maps road tiles activate automatically once Super Admin adds a Google Maps
            API key (Super Admin → Settings → Maps). Showing live GPS vector view.
          </span>
        </div>
      )}

      {/* Top-Left Region Floating Pill */}
      <div
        className={`absolute left-3.5 z-20 flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur-md transition-all ${topControlOffsetClass} ${
          effectiveDarkMode
            ? "border-slate-700/80 bg-[#111827]/92 text-slate-100"
            : "border-slate-200/90 bg-white/95 text-slate-800"
        }`}
      >
        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#6D28D9] dark:text-violet-400" />
        <span className="max-w-[200px] truncate">{regionLabel || "Live Dispatch Region"}</span>
        {liveCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            {liveCount} live
          </span>
        )}
      </div>

      {/* Top-Right Controls: All Routes Toggle + Fullscreen */}
      <div className={`absolute right-3.5 z-20 flex items-center gap-2 ${topControlOffsetClass}`}>
        <button
          type="button"
          onClick={onToggleAllRoutes}
          aria-pressed={showAllRoutes}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur-md transition ${
            showAllRoutes
              ? "border-[#6D28D9] bg-[#6D28D9] text-white shadow-[#6D28D9]/25 hover:bg-[#5B21B6]"
              : effectiveDarkMode
                ? "border-slate-700/80 bg-[#111827]/92 text-slate-200 hover:bg-slate-800"
                : "border-slate-200/90 bg-white/95 text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>All routes</span>
        </button>

        <button
          type="button"
          onClick={handleToggleFullscreen}
          title={effectiveFullscreen ? "Exit fullscreen" : "Fullscreen map"}
          aria-label={effectiveFullscreen ? "Exit fullscreen" : "Fullscreen map"}
          className={`flex h-8 w-8 items-center justify-center rounded-full border shadow-sm backdrop-blur-md transition ${
            effectiveDarkMode
              ? "border-slate-700/80 bg-[#111827]/92 text-slate-200 hover:bg-slate-800"
              : "border-slate-200/90 bg-white/95 text-slate-700 hover:bg-slate-50"
          }`}
        >
          {effectiveFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Bottom-Right Floating GPS & Zoom Controls */}
      <div className="absolute bottom-4 right-3.5 z-20 flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={handleRecenter}
          title="Recenter GPS"
          aria-label="Recenter GPS"
          className={`flex h-9 w-9 items-center justify-center rounded-xl border shadow-sm backdrop-blur-md transition ${
            effectiveDarkMode
              ? "border-slate-700/80 bg-[#111827]/92 text-slate-200 hover:bg-slate-800 hover:text-violet-300"
              : "border-slate-200/90 bg-white/95 text-slate-700 hover:bg-slate-50 hover:text-[#6D28D9]"
          }`}
        >
          <Crosshair className="h-4 w-4" />
        </button>

        <div
          className={`flex flex-col overflow-hidden rounded-xl border shadow-sm backdrop-blur-md ${
            effectiveDarkMode
              ? "border-slate-700/80 bg-[#111827]/92 text-slate-200 divide-y divide-slate-800"
              : "border-slate-200/90 bg-white/95 text-slate-700 divide-y divide-slate-200/80"
          }`}
        >
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="flex h-8 w-9 items-center justify-center transition hover:bg-slate-100/80 dark:hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="flex h-8 w-9 items-center justify-center transition hover:bg-slate-100/80 dark:hover:bg-slate-800"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Live Google Maps Viewport */}
      {useRealGoogleMap ? (
        <div ref={mapCanvasRef} className="h-full w-full" />
      ) : (
        /* Interactive Vector Grid Live Map Fallback (Graceful, Pan/Zoomable, 60fps Animated) */
        <div
          className="relative h-full w-full cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest("[data-map-interactive='true']")) return;
            dragStateRef.current = { dragging: true, lastX: e.clientX, lastY: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!dragStateRef.current.dragging) return;
            const dx = e.clientX - dragStateRef.current.lastX;
            const dy = e.clientY - dragStateRef.current.lastY;
            dragStateRef.current.lastX = e.clientX;
            dragStateRef.current.lastY = e.clientY;
            setVectorPan((prev) => ({ dx: prev.dx + dx, dy: prev.dy + dy }));
          }}
          onPointerUp={() => {
            dragStateRef.current.dragging = false;
          }}
          onPointerLeave={() => {
            dragStateRef.current.dragging = false;
          }}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) < 4) return;
            setVectorZoom((z) => {
              const factor = e.deltaY < 0 ? 1.09 : 0.92;
              return Math.max(0.6, Math.min(3.5, Number((z * factor).toFixed(3))));
            });
          }}
        >
          <svg
            viewBox={`0 0 ${vectorProjection.VW} ${vectorProjection.VH}`}
            preserveAspectRatio="xMidYMid slice"
            className="h-full w-full"
          >
            <defs>
              <pattern
                id={`${mapUid}-grid`}
                width="44"
                height="44"
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${vectorPan.dx % 44} ${vectorPan.dy % 44})`}
              >
                <path
                  d="M 44 0 L 0 0 0 44"
                  fill="none"
                  stroke={effectiveDarkMode ? "#1e293b" : "#dfe5ef"}
                  strokeWidth="0.9"
                />
              </pattern>
              <pattern
                id={`${mapUid}-subgrid`}
                width="176"
                height="176"
                patternUnits="userSpaceOnUse"
                patternTransform={`translate(${vectorPan.dx % 176} ${vectorPan.dy % 176})`}
              >
                <path
                  d="M 176 0 L 0 0 0 176"
                  fill="none"
                  stroke={effectiveDarkMode ? "#263348" : "#cfd8e6"}
                  strokeWidth="1.2"
                />
              </pattern>
              <filter id={`${mapUid}-pin-shadow`} x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#0F172A" floodOpacity="0.28" />
              </filter>
            </defs>

            {/* Minimal Cartographic Backdrop */}
            <rect
              width={vectorProjection.VW}
              height={vectorProjection.VH}
              fill={effectiveDarkMode ? "#0d121b" : "#f3f5f8"}
            />

            {/* Subtle Stylized Urban Parks & Water Contours */}
            <g
              transform={`translate(${vectorPan.dx * 0.45} ${vectorPan.dy * 0.45})`}
              opacity={effectiveDarkMode ? 0.65 : 0.9}
            >
              <path
                d="M-40 130 C 90 95, 210 155, 295 110 C 340 85, 365 20, 420 0 L -40 0 Z"
                fill={effectiveDarkMode ? "#091524" : "#d8ebf9"}
              />
              <ellipse
                cx="810"
                cy="165"
                rx="118"
                ry="62"
                transform="rotate(-14 810 165)"
                fill={effectiveDarkMode ? "#0f221c" : "#e1f1e7"}
              />
              <ellipse
                cx="195"
                cy="485"
                rx="135"
                ry="56"
                transform="rotate(10 195 485)"
                fill={effectiveDarkMode ? "#0f221c" : "#e1f1e7"}
              />
              <ellipse
                cx="860"
                cy="525"
                rx="140"
                ry="52"
                transform="rotate(-8 860 525)"
                fill={effectiveDarkMode ? "#091524" : "#d8ebf9"}
              />
            </g>

            {/* Coordinate Grid & Stylized Arterial Road Network */}
            <rect width={vectorProjection.VW} height={vectorProjection.VH} fill={`url(#${mapUid}-grid)`} />
            <rect width={vectorProjection.VW} height={vectorProjection.VH} fill={`url(#${mapUid}-subgrid)`} />

            <g
              transform={`translate(${vectorPan.dx * 0.65} ${vectorPan.dy * 0.65})`}
              fill="none"
              strokeLinecap="round"
            >
              <path
                d="M -60 220 Q 260 260, 520 200 T 1080 285"
                stroke={effectiveDarkMode ? "#1f2b3f" : "#ffffff"}
                strokeWidth="7"
              />
              <path
                d="M 160 -40 Q 340 240, 470 360 T 790 660"
                stroke={effectiveDarkMode ? "#1f2b3f" : "#ffffff"}
                strokeWidth="6.5"
              />
              <path
                d="M -50 475 Q 330 410, 620 430 T 1060 360"
                stroke={effectiveDarkMode ? "#192334" : "#ffffff"}
                strokeWidth="5"
              />
              <path
                d="M 650 -30 Q 610 210, 560 360 T 490 650"
                stroke={effectiveDarkMode ? "#192334" : "#ffffff"}
                strokeWidth="5"
              />
            </g>

            {/* Route Polylines */}
            {vectorRoutes.map(({ vehicle, isSelected, isDelayed, fullPath, completed, upcoming }) => {
              const purpleAccent = effectiveDarkMode ? "#8B5CF6" : "#6D28D9";
              const amberAccent = effectiveDarkMode ? "#F59E0B" : "#D97706";
              const completedStroke = effectiveDarkMode ? "#34D399" : "#10B981";
              const upcomingStroke = isDelayed ? amberAccent : purpleAccent;

              if (isSelected || !showAllRoutes) {
                return (
                  <g key={`route-${vehicle.id}`}>
                    {completed.length >= 2 && (
                      <polyline
                        points={toSvgPoints(completed)}
                        fill="none"
                        stroke={completedStroke}
                        strokeWidth="4.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeOpacity="0.82"
                      />
                    )}
                    {upcoming.length >= 2 && (
                      <>
                        <polyline
                          points={toSvgPoints(upcoming)}
                          fill="none"
                          stroke={upcomingStroke}
                          strokeWidth="6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeOpacity="0.22"
                        />
                        <polyline
                          points={toSvgPoints(upcoming)}
                          fill="none"
                          stroke={upcomingStroke}
                          strokeWidth="3.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray="8 7"
                        />
                      </>
                    )}
                  </g>
                );
              }

              if (fullPath.length < 2) return null;
              const secondaryColor = isDelayed
                ? amberAccent
                : vehicle.color_hex?.trim() || purpleAccent;
              return (
                <polyline
                  key={`route-sec-${vehicle.id}`}
                  points={toSvgPoints(fullPath)}
                  fill="none"
                  stroke={secondaryColor}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity="0.55"
                />
              );
            })}

            {/* Numbered Stop Pins */}
            {vectorRoutes.map(({ vehicle, isSelected, stops }) =>
              stops.map((stop) => {
                if (!isValidCoord(stop.lat, stop.lng)) return null;
                const { x, y } = vectorProjection.project(stop.lat as number, stop.lng as number);
                const kind = getStopVisualKind(stop.status);
                const accent = effectiveDarkMode ? "#8B5CF6" : "#6D28D9";
                const emerald = effectiveDarkMode ? "#34D399" : "#10B981";
                const amber = effectiveDarkMode ? "#F59E0B" : "#D97706";

                if (showAllRoutes && !isSelected) {
                  return (
                    <circle
                      key={`stop-mini-${stop.id}`}
                      data-map-interactive="true"
                      cx={x}
                      cy={y}
                      r={4.5}
                      fill={
                        kind === "completed"
                          ? emerald
                          : kind === "delayed"
                            ? amber
                            : kind === "active"
                              ? accent
                              : effectiveDarkMode
                                ? "#0F172A"
                                : "#FFFFFF"
                      }
                      stroke={kind === "pending" ? "#64748B" : "#FFFFFF"}
                      strokeWidth="1.6"
                      className="cursor-pointer"
                      onClick={() => onSelectVehicle(vehicle.id)}
                    >
                      <title>{`Stop #${stop.sequence} · ${stop.label}`}</title>
                    </circle>
                  );
                }

                return (
                  <g
                    key={`stop-${stop.id}`}
                    data-map-interactive="true"
                    transform={`translate(${x}, ${y})`}
                    filter={`url(#${mapUid}-pin-shadow)`}
                    className="cursor-pointer"
                    onClick={() => onSelectVehicle(vehicle.id)}
                  >
                    <title>{`Stop #${stop.sequence} · ${stop.label}${stop.address ? ` — ${stop.address}` : ""}`}</title>
                    {kind === "completed" ? (
                      <>
                        <circle r={11.5} fill={emerald} stroke="#FFFFFF" strokeWidth="2.2" />
                        <text
                          y="3.8"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill="#FFFFFF"
                        >
                          {stop.sequence}
                        </text>
                      </>
                    ) : kind === "active" || kind === "delayed" ? (
                      <>
                        <circle
                          r={16.5}
                          fill={kind === "delayed" ? amber : accent}
                          fillOpacity="0.22"
                        />
                        <circle
                          r={11.5}
                          fill={effectiveDarkMode ? "#111827" : "#FFFFFF"}
                          stroke={kind === "delayed" ? amber : accent}
                          strokeWidth="2.8"
                        />
                        <text
                          y="3.8"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill={kind === "delayed" ? amber : accent}
                        >
                          {stop.sequence}
                        </text>
                      </>
                    ) : (
                      <>
                        <circle
                          r={11}
                          fill={effectiveDarkMode ? "#0F172A" : "#FFFFFF"}
                          stroke={effectiveDarkMode ? "#94A3B8" : "#475569"}
                          strokeWidth="2"
                        />
                        <text
                          y="3.8"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill={effectiveDarkMode ? "#F8FAFC" : "#0F172A"}
                        >
                          {stop.sequence}
                        </text>
                      </>
                    )}
                  </g>
                );
              })
            )}

            {/* 60fps Animated Vehicle Markers (Selected Rendered Last on Top) */}
            {[...vehicles]
              .sort((a, b) => {
                const aScore = a.id === selectedVehicleId ? 2 : a.id === hoveredVehicleId ? 1 : 0;
                const bScore = b.id === selectedVehicleId ? 2 : b.id === hoveredVehicleId ? 1 : 0;
                return aScore - bScore;
              })
              .map((vehicle) => {
                const anim = vectorAnimatedPos[vehicle.id];
                const fallbackPos = getVehicleCoords(vehicle);
                const lat = anim?.lat ?? fallbackPos?.lat;
                const lng = anim?.lng ?? fallbackPos?.lng;
                if (!isValidCoord(lat, lng)) return null;

                const heading =
                  anim?.heading ?? resolveInitialHeading(vehicle, { lat: lat as number, lng: lng as number });
                const { x, y } = vectorProjection.project(lat as number, lng as number);
                const isSelected = selectedVehicleId === vehicle.id;
                const isHovered = hoveredVehicleId === vehicle.id;
                const isMoving = vehicle.status === "in_transit" || vehicle.status === "delayed";
                const fill = getVehicleBadgeColor(vehicle.status, isSelected);
                const r = isSelected ? 15.5 : 13.5;
                const showCapsule = isSelected || isHovered;
                const label = formatCapsuleText(vehicle);
                const telemetryBadge = getTelemetryBadgeInfo(vehicle);
                const breached = isColdChainBreached(vehicle);
                const longestLen = Math.max(label.length, telemetryBadge.label.length);
                const pillW = Math.min(220, Math.max(126, longestLen * 6.4 + 28));
                const dotColor = breached
                  ? "#F43F5E"
                  : vehicle.status === "in_transit"
                    ? "#34D399"
                    : vehicle.status === "delayed"
                      ? "#FBBF24"
                      : "#94A3B8";

                return (
                  <g
                    key={`veh-${vehicle.id}`}
                    data-map-interactive="true"
                    transform={`translate(${x}, ${y})`}
                    className="cursor-pointer"
                    onClick={() => onSelectVehicle(vehicle.id)}
                    onMouseEnter={() => setHoveredVehicleId(vehicle.id)}
                    onMouseLeave={() =>
                      setHoveredVehicleId((prev) => (prev === vehicle.id ? null : prev))
                    }
                  >
                    {/* Pulsing Radar Halo for Selected Moving Vehicle */}
                    {isSelected && isMoving && (
                      <>
                        <circle r={r + 3} fill={fill} fillOpacity="0.28">
                          <animate
                            attributeName="r"
                            values={`${r + 2};${r + 14}`}
                            dur="1.7s"
                            repeatCount="indefinite"
                          />
                          <animate
                            attributeName="opacity"
                            values="0.5;0"
                            dur="1.7s"
                            repeatCount="indefinite"
                          />
                        </circle>
                        <circle r={r + 5} fill={fill} fillOpacity="0.16" />
                      </>
                    )}
                    {isSelected && !isMoving && (
                      <circle r={r + 5} fill={fill} fillOpacity="0.22" />
                    )}

                    {/* Floating Dark Capsule Label on Selected / Hovered */}
                    {showCapsule && (
                      <g transform="translate(0, -40)">
                        <rect
                          x={-pillW / 2}
                          y={-26}
                          width={pillW}
                          height={38}
                          rx={11}
                          fill="#0F172A"
                          fillOpacity="0.95"
                          stroke={breached ? "#F43F5E" : "#334155"}
                          strokeWidth={breached ? "1.4" : "1"}
                        />
                        <path d="M-5 12 L0 17 L5 12 Z" fill="#0F172A" fillOpacity="0.95" />
                        <circle cx={-pillW / 2 + 12} cy={-13.5} r={3} fill={dotColor} />
                        <text
                          x={-pillW / 2 + 20}
                          y={-10}
                          fontSize="11"
                          fontWeight="600"
                          fill="#F8FAFC"
                        >
                          {label}
                        </text>
                        <circle cx={-pillW / 2 + 12} cy={1.5} r={2.6} fill={telemetryBadge.dotHex} />
                        <text
                          x={-pillW / 2 + 20}
                          y={4.5}
                          fontSize="9.5"
                          fontWeight="600"
                          fill="#CBD5E1"
                        >
                          {telemetryBadge.label}
                        </text>
                      </g>
                    )}

                    {/* Vehicle Directional Chevron or Idle Truck Circle */}
                    <g filter={`url(#${mapUid}-pin-shadow)`}>
                      <circle r={r} fill={fill} stroke="#FFFFFF" strokeWidth="2.5" />
                      {isMoving ? (
                        <g transform={`rotate(${Math.round(heading)})`}>
                          <path
                            d="M0 -7.6 L5.8 6 L0 3 L-5.8 6 Z"
                            fill="#FFFFFF"
                            stroke="#FFFFFF"
                            strokeWidth="0.6"
                            strokeLinejoin="round"
                          />
                        </g>
                      ) : (
                        <g transform="translate(-7.5, -6.5)">
                          <rect x="0.8" y="2.2" width="8.6" height="6.8" rx="1.2" fill="#FFFFFF" />
                          <path d="M9.8 4.4 H12.6 L14.4 6.6 V9 H9.8 Z" fill="#FFFFFF" />
                          <circle cx="3.8" cy="10.2" r="1.5" fill="#E2E8F0" />
                          <circle cx="11.8" cy="10.2" r="1.5" fill="#E2E8F0" />
                        </g>
                      )}
                    </g>
                  </g>
                );
              })}
          </svg>

          {/* Subtle Bottom-Left Legend Pill in Vector Mode */}
          <div
            className={`pointer-events-none absolute bottom-4 left-3.5 z-10 flex items-center gap-3 rounded-full border px-3 py-1.5 text-[10.5px] font-medium backdrop-blur-md ${
              effectiveDarkMode
                ? "border-slate-700/80 bg-[#111827]/88 text-slate-300"
                : "border-slate-200/90 bg-white/90 text-slate-600"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#6D28D9]" />
              En route
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D97706]" />
              Delayed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#475569]" />
              Idle
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

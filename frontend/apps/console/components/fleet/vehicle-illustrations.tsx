"use client";

import React, { useId } from "react";
import type { FleetVehicleType } from "./types";

export type FleetVehicleMeta = {
  label: string;
  shortLabel: string;
  defaultLoadKg: number;
  defaultColor: string;
};

export const VEHICLE_TYPE_META: Record<FleetVehicleType, FleetVehicleMeta> = {
  box_truck: {
    label: "Box Truck",
    shortLabel: "Box Truck",
    defaultLoadKg: 3500,
    defaultColor: "#6D28D9",
  },
  cargo_van: {
    label: "Cargo Van",
    shortLabel: "Cargo Van",
    defaultLoadKg: 1200,
    defaultColor: "#2563EB",
  },
  heavy_truck: {
    label: "Heavy Truck",
    shortLabel: "Heavy Truck",
    defaultLoadKg: 10000,
    defaultColor: "#EAB308",
  },
  mini_truck: {
    label: "Mini Truck",
    shortLabel: "Mini Truck",
    defaultLoadKg: 1500,
    defaultColor: "#10B981",
  },
  reefer_truck: {
    label: "Reefer Truck",
    shortLabel: "Reefer",
    defaultLoadKg: 4000,
    defaultColor: "#0891B2",
  },
  ev_three_wheeler: {
    label: "EV 3-Wheeler",
    shortLabel: "EV 3W",
    defaultLoadKg: 500,
    defaultColor: "#10B981",
  },
  two_wheeler: {
    label: "Delivery Scooter",
    shortLabel: "Scooter",
    defaultLoadKg: 40,
    defaultColor: "#E11D48",
  },
};

export type FleetLiveryColor = {
  id: string;
  name: string;
  label: string;
  hex: string;
};

export const FLEET_LIVERY_COLORS: readonly FleetLiveryColor[] = [
  { id: "purple", name: "Console Purple", label: "Console Purple", hex: "#6D28D9" },
  { id: "blue", name: "Royal Blue", label: "Royal Blue", hex: "#2563EB" },
  { id: "emerald", name: "Emerald", label: "Emerald", hex: "#10B981" },
  { id: "amber", name: "Amber Gold", label: "Amber Gold", hex: "#EAB308" },
  { id: "slate", name: "Slate", label: "Slate", hex: "#475569" },
  { id: "cyan", name: "Cyan", label: "Cyan", hex: "#0891B2" },
  { id: "rose", name: "Rose", label: "Rose", hex: "#E11D48" },
] as const;

export type FleetVehicleSvgSize = "sm" | "md" | "lg";

export type FleetVehicleSvgProps = {
  type: FleetVehicleType;
  color?: string | null;
  className?: string;
  size?: FleetVehicleSvgSize;
  facing?: "right" | "left";
};

const SIZE_CLASS_MAP: Record<FleetVehicleSvgSize, string> = {
  sm: "h-[34px] w-[62px]",
  md: "h-[46px] w-[84px]",
  lg: "h-[74px] w-[136px]",
};

function normalizeHex(input: string | null | undefined, fallback: string): string {
  const raw = (input ?? "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  }
  return fallback;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixHex(hexA: string, hexB: string, ratioB: number): string {
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

type LiveryPalette = {
  main: string;
  light: string;
  soft: string;
  dark: string;
  deep: string;
};

function buildPalette(baseHex: string): LiveryPalette {
  return {
    main: baseHex,
    light: mixHex(baseHex, "#FFFFFF", 0.28),
    soft: mixHex(baseHex, "#FFFFFF", 0.8),
    dark: mixHex(baseHex, "#0F172A", 0.3),
    deep: mixHex(baseHex, "#0F172A", 0.54),
  };
}

function VehicleWheel({
  cx,
  cy,
  r,
  uid,
  discBrake = false,
}: {
  cx: number;
  cy: number;
  r: number;
  uid: string;
  discBrake?: boolean;
}) {
  const rimR = r * 0.56;
  const hubR = r * 0.22;
  const spokeOuter = rimR * 0.84;

  return (
    <g>
      {/* Tire casing */}
      <circle cx={cx} cy={cy} r={r} fill={`url(#${uid}-tire)`} stroke="#0B1120" strokeWidth="0.9" />
      {/* Subtle sidewall highlight */}
      <circle
        cx={cx}
        cy={cy}
        r={r * 0.82}
        fill="none"
        stroke="#475569"
        strokeOpacity="0.45"
        strokeWidth="0.7"
      />
      {/* Alloy rim */}
      <circle cx={cx} cy={cy} r={rimR} fill={`url(#${uid}-rim)`} stroke="#64748B" strokeWidth="0.65" />
      {/* Inner recessed drum / disc */}
      <circle cx={cx} cy={cy} r={rimR * 0.72} fill={discBrake ? "#334155" : "#475569"} />
      {/* 5-spoke spinning-ready rim detail */}
      {[0, 72, 144, 216, 288].map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const x2 = cx + Math.cos(rad) * spokeOuter;
        const y2 = cy + Math.sin(rad) * spokeOuter;
        return (
          <line
            key={deg}
            x1={cx}
            y1={cy}
            x2={x2}
            y2={y2}
            stroke="#E2E8F0"
            strokeWidth={Math.max(1.1, r * 0.14)}
            strokeLinecap="round"
          />
        );
      })}
      {/* Center lug hub */}
      <circle cx={cx} cy={cy} r={hubR} fill="#F8FAFC" stroke="#64748B" strokeWidth="0.6" />
      <circle cx={cx} cy={cy} r={hubR * 0.42} fill="#334155" />
    </g>
  );
}

export function FleetVehicleSvg({
  type,
  color,
  className,
  size = "md",
  facing = "right",
}: FleetVehicleSvgProps) {
  const rawId = useId();
  const uid = `fv${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const meta = VEHICLE_TYPE_META[type] ?? VEHICLE_TYPE_META.box_truck;
  const resolvedHex = normalizeHex(color, meta.defaultColor);
  const p = buildPalette(resolvedHex);

  const dimensionClasses = className ? className : SIZE_CLASS_MAP[size];

  return (
    <svg
      viewBox="0 0 140 76"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={meta.label}
      className={`select-none shrink-0 ${dimensionClasses}`}
      style={facing === "left" ? { transform: "scaleX(-1)" } : undefined}
    >
      <defs>
        {/* Ground shadow gradient */}
        <radialGradient id={`${uid}-shadow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#0F172A" stopOpacity="0.34" />
          <stop offset="68%" stopColor="#0F172A" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0" />
        </radialGradient>

        {/* Pearl metallic white cargo body */}
        <linearGradient id={`${uid}-body-white`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="62%" stopColor="#F4F7FB" />
          <stop offset="100%" stopColor="#DCE4EE" />
        </linearGradient>

        {/* Tinted metallic white-silver cab/body */}
        <linearGradient id={`${uid}-body-silver`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="55%" stopColor="#E2E8F0" />
          <stop offset="100%" stopColor="#CBD5E1" />
        </linearGradient>

        {/* Livery primary vertical metallic shade */}
        <linearGradient id={`${uid}-livery`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.light} />
          <stop offset="48%" stopColor={p.main} />
          <stop offset="100%" stopColor={p.dark} />
        </linearGradient>

        {/* Livery soft container tint */}
        <linearGradient id={`${uid}-livery-soft`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.light} />
          <stop offset="18%" stopColor={p.main} />
          <stop offset="86%" stopColor={p.main} />
          <stop offset="100%" stopColor={p.dark} />
        </linearGradient>

        {/* Smoked automotive window glass */}
        <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="42%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>

        {/* Cold-chain ice cyan accent */}
        <linearGradient id={`${uid}-ice`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#0284C7" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#BAE6FD" />
        </linearGradient>

        {/* Tire radial shading */}
        <radialGradient id={`${uid}-tire`} cx="45%" cy="38%" r="60%">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="65%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#090D16" />
        </radialGradient>

        {/* Brushed alloy rim */}
        <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="55%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#94A3B8" />
        </linearGradient>

        {/* Headlight glow */}
        <linearGradient id={`${uid}-headlight`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>

      {/* ==================== 1. BOX TRUCK ==================== */}
      {type === "box_truck" && (
        <g>
          <ellipse cx="70" cy="68.5" rx="58" ry="4.6" fill={`url(#${uid}-shadow)`} />

          {/* Underbody chassis rail & fuel tank */}
          <rect x="14" y="51" width="104" height="6" rx="2" fill="#1E293B" />
          <rect x="52" y="53" width="22" height="5.5" rx="1.6" fill="#475569" stroke="#1E293B" strokeWidth="0.7" />
          {/* Rear mudflap */}
          <path d="M18 53 L21 63 L24 63 L22 53 Z" fill="#0F172A" />

          {/* Main insulated white cargo box */}
          <rect
            x="10"
            y="12"
            width="76"
            height="41"
            rx="3.2"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />
          {/* Subtle top specular edge */}
          <path d="M13 13.4 H83" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
          {/* Vertical panel seam grooves */}
          <line x1="29" y1="14" x2="29" y2="43" stroke="#CBD5E1" strokeWidth="0.75" />
          <line x1="48" y1="14" x2="48" y2="43" stroke="#CBD5E1" strokeWidth="0.75" />
          <line x1="67" y1="14" x2="67" y2="43" stroke="#CBD5E1" strokeWidth="0.75" />

          {/* Livery bottom stripe + fine upper pinstripe */}
          <path
            d="M10.5 44.5 H85.5 V50.2 C85.5 51.6 84.4 52.6 83 52.6 H13 C11.6 52.6 10.5 51.6 10.5 50.2 Z"
            fill={`url(#${uid}-livery)`}
          />
          <rect x="10.5" y="41.8" width="75" height="1.5" fill={p.main} fillOpacity="0.75" />
          {/* Rear taillight & amber side marker */}
          <rect x="10.4" y="46.2" width="2.2" height="4.8" rx="0.8" fill="#EF4444" />
          <rect x="15" y="49.2" width="3.5" height="1.6" rx="0.6" fill="#F59E0B" />
          <rect x="78" y="49.2" width="3.5" height="1.6" rx="0.6" fill="#F59E0B" />

          {/* Aerodynamic cab roof deflector */}
          <path
            d="M89 24.5 C92 15.5 98 13.5 107 14.5 L112 24.5 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.dark}
            strokeWidth="0.7"
          />
          <path d="M92.5 22.5 C95 16.8 99.5 15.5 105.5 16.2" stroke="#FFFFFF" strokeOpacity="0.35" strokeWidth="1" strokeLinecap="round" />

          {/* Forward commercial cab */}
          <path
            d="M89 25 C89 23.8 90 23 91.2 23 H111.5 C114.2 23 116.5 24.4 118 26.8 L125.6 39 C127.2 41.4 128 43.8 128 46.6 V54.5 C128 56 126.8 57 125.3 57 H89 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeOpacity="0.7"
            strokeWidth="0.85"
          />
          {/* Cab lower metallic bumper & step */}
          <path
            d="M117 51.5 H128.8 C129.6 51.5 130 52.1 130 53 V56.5 C130 57.4 129.3 58 128.4 58 H115.5 Z"
            fill="#1E293B"
          />
          <rect x="91" y="54" width="6.5" height="2.4" rx="0.8" fill="#0F172A" />

          {/* Smoked cab window & raked windshield */}
          <path
            d="M95 26.2 H110.6 C112.4 26.2 114 27.1 115 28.7 L120.4 37.6 C120.9 38.4 120.3 39.4 119.3 39.4 H95 C94.2 39.4 93.6 38.8 93.6 38 V27.6 C93.6 26.8 94.2 26.2 95 26.2 Z"
            fill={`url(#${uid}-glass)`}
            stroke="#0F172A"
            strokeWidth="0.75"
          />
          {/* Window mullion & specular glass glare */}
          <line x1="108.5" y1="26.5" x2="111.5" y2="39.2" stroke="#0F172A" strokeWidth="1.2" />
          <path d="M97.5 27.5 L103 27.5 L98.5 38 L95.2 38 Z" fill="#FFFFFF" fillOpacity="0.18" />
          <path d="M112.2 27.6 L114.6 27.6 L118.4 36.2 L116.2 36.2 Z" fill="#FFFFFF" fillOpacity="0.22" />

          {/* Door seam, handle & side mirror */}
          <path d="M93.5 40.5 V53.5 M96.2 42.6 H100.5" stroke={p.deep} strokeWidth="1.1" strokeLinecap="round" />
          <path d="M119.5 30.5 L123 30.5 L123 36.2 L120.4 36.2" stroke="#0F172A" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="122" y="29.5" width="2.8" height="6.8" rx="1" fill="#1E293B" />

          {/* Front grille vents & LED headlamp */}
          <rect x="122.5" y="42.5" width="5.2" height="1.3" rx="0.5" fill="#0F172A" fillOpacity="0.65" />
          <rect x="122.5" y="44.8" width="5.2" height="1.3" rx="0.5" fill="#0F172A" fillOpacity="0.65" />
          <path d="M123.8 47.4 H128 V50.6 H124.2 C123.5 50.6 123 50 123 49.2 V48.2 C123 47.7 123.3 47.4 123.8 47.4 Z" fill={`url(#${uid}-headlight)`} />
          <rect x="120.5" y="48.2" width="2" height="1.8" rx="0.5" fill="#F59E0B" />

          {/* Wheel wells */}
          <path d="M21 57 A12 12 0 0 1 45 57 Z" fill="#0B1120" />
          <path d="M96 57 A12 12 0 0 1 120 57 Z" fill="#0B1120" />

          <VehicleWheel cx={33} cy={57.5} r={9.5} uid={uid} />
          <VehicleWheel cx={108} cy={57.5} r={9.5} uid={uid} />
        </g>
      )}

      {/* ==================== 2. CARGO VAN ==================== */}
      {type === "cargo_van" && (
        <g>
          <ellipse cx="71" cy="68.5" rx="56" ry="4.5" fill={`url(#${uid}-shadow)`} />

          {/* Unibody aerodynamic van shell */}
          <path
            d="M17 56.5 C15 56.5 14 55.2 14 53.2 V28.5 C14 23.4 17.8 20.5 23.5 20.5 H88.5 C95.5 20.5 101.2 22.8 106.2 27.6 L116.5 37.6 L124.2 40.4 C126.8 41.4 128.2 43.6 128.2 46.5 V54.2 C128.2 55.7 127 56.8 125.4 56.8 H17 Z"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.68"
            strokeWidth="0.95"
          />

          {/* Roof contour highlight */}
          <path d="M23 22.2 H87.5 C93.2 22.2 98.2 24 102.5 27.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />

          {/* Dynamic lower livery cladding & side swoosh band */}
          <path
            d="M14.6 46.5 H127.6 V53.6 C127.6 55.2 126.5 56.2 125 56.2 H17.2 C15.7 56.2 14.6 55.2 14.6 53.6 Z"
            fill={`url(#${uid}-livery)`}
          />
          <path
            d="M15 43.5 L88 43.5 C95 43.5 100 41.2 104 39.4 L104 41.6 C99.6 43.8 94.5 45.2 88 45.2 L15 45.2 Z"
            fill={p.main}
            fillOpacity="0.82"
          />
          {/* Subtle upper cargo tint panel */}
          <rect x="20" y="25.5" width="60" height="14.5" rx="2.2" fill={p.soft} fillOpacity="0.55" stroke="#CBD5E1" strokeWidth="0.6" />

          {/* Sliding cargo door rail & panel seams */}
          <line x1="20" y1="38.5" x2="54" y2="38.5" stroke="#64748B" strokeWidth="1.05" strokeLinecap="round" />
          <path d="M55 21.5 V55.5 M84 21.5 V55.5" stroke="#94A3B8" strokeOpacity="0.7" strokeWidth="0.85" />
          {/* Recessed door handles */}
          <rect x="57.5" y="40.2" width="4.4" height="1.7" rx="0.7" fill="#334155" />
          <rect x="87" y="40.2" width="4.4" height="1.7" rx="0.7" fill="#334155" />

          {/* Panoramic smoked cab window & raked windshield */}
          <path
            d="M87.5 25.5 H94.8 C98.6 25.5 102 27.2 104.8 30 L113.2 38.2 C113.8 38.8 113.3 39.8 112.4 39.8 H87.5 C86.7 39.8 86 39.1 86 38.3 V27 C86 26.2 86.7 25.5 87.5 25.5 Z"
            fill={`url(#${uid}-glass)`}
            stroke="#0F172A"
            strokeWidth="0.75"
          />
          <line x1="101.8" y1="27.2" x2="105.2" y2="39.6" stroke="#0F172A" strokeWidth="1.15" />
          <path d="M89.5 26.8 L94 26.8 L90.2 38.6 L87.5 38.6 Z" fill="#FFFFFF" fillOpacity="0.18" />
          <path d="M104.5 29.8 L106.8 32 L109.8 38.4 L107.6 38.4 Z" fill="#FFFFFF" fillOpacity="0.24" />

          {/* Wing mirror */}
          <path d="M108.5 36.2 L113.5 34.4 C114.6 34 115.6 34.7 115.6 35.8 V37.6 C115.6 38.5 114.9 39.1 114 39.1 H109.5 Z" fill="#1E293B" />

          {/* Rear vertical taillight pillar & bumpers */}
          <rect x="14.2" y="31" width="2.6" height="11.5" rx="1" fill="#EF4444" />
          <path d="M13 51.5 H22 V57.2 H14.5 C13.5 57.2 13 56.4 13 55.4 Z" fill="#1E293B" />
          <path d="M119 50.8 H128.8 C129.6 50.8 130 51.4 130 52.3 V56 C130 56.9 129.2 57.5 128.3 57.5 H117.5 Z" fill="#1E293B" />
          {/* Rocker sill */}
          <rect x="46" y="54.5" width="49" height="3" rx="1" fill="#1E293B" />

          {/* Front LED headlamp & grille */}
          <path d="M121.8 43.2 L127.6 44.2 V47.8 L122.4 47.4 C121.6 47.3 121 46.7 121 45.9 V44.1 C121 43.5 121.3 43.1 121.8 43.2 Z" fill={`url(#${uid}-headlight)`} />
          <line x1="124.2" y1="49.2" x2="128" y2="49.2" stroke="#0F172A" strokeWidth="1.2" />

          {/* Wheel arches */}
          <path d="M24.5 58 A11.8 11.8 0 0 1 48 58 Z" fill="#0B1120" />
          <path d="M94 58 A11.8 11.8 0 0 1 117.5 58 Z" fill="#0B1120" />

          <VehicleWheel cx={36.2} cy={58} r={9.2} uid={uid} />
          <VehicleWheel cx={105.8} cy={58} r={9.2} uid={uid} />
        </g>
      )}

      {/* ==================== 3. HEAVY TRUCK ==================== */}
      {type === "heavy_truck" && (
        <g>
          <ellipse cx="70" cy="68.5" rx="64" ry="4.6" fill={`url(#${uid}-shadow)`} />

          {/* Full heavy chassis rail & side underrun guard */}
          <rect x="8" y="50.5" width="121" height="5.8" rx="1.6" fill="#1E293B" />
          <rect x="54" y="53.5" width="35" height="3.2" rx="1" fill="#64748B" />
          <rect x="61" y="52.2" width="19" height="5.2" rx="1.4" fill="#334155" stroke="#0F172A" strokeWidth="0.6" />

          {/* Long full-tinted commercial cargo container */}
          <rect
            x="6"
            y="10"
            width="85"
            height="42"
            rx="2.6"
            fill={`url(#${uid}-livery-soft)`}
            stroke={p.deep}
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />
          {/* Container top aluminum header rail */}
          <rect x="6.5" y="10.4" width="84" height="3.2" rx="1" fill="#FFFFFF" fillOpacity="0.28" />
          {/* Container vertical corrugation shading ribs */}
          {[16, 25, 34, 43, 52, 61, 70, 79].map((x) => (
            <g key={x}>
              <line x1={x} y1="14.5" x2={x} y2="48" stroke={p.deep} strokeOpacity="0.24" strokeWidth="1.2" />
              <line x1={x + 1.1} y1="14.5" x2={x + 1.1} y2="48" stroke="#FFFFFF" strokeOpacity="0.18" strokeWidth="0.8" />
            </g>
          ))}
          {/* Reflective fleet safety conspicuity strip along lower beam */}
          <rect x="7" y="48.6" width="83" height="2.4" fill={p.deep} fillOpacity="0.55" />
          {[10, 22, 34, 46, 58, 70, 81].map((x) => (
            <rect key={x} x={x} y="49.1" width="6.5" height="1.3" rx="0.4" fill="#F8FAFC" fillOpacity="0.82" />
          ))}
          {/* Rear taillight cluster */}
          <rect x="6.2" y="44.2" width="2.2" height="5" rx="0.6" fill="#EF4444" />

          {/* Chrome vertical exhaust stack between container and cab */}
          <path d="M92.5 50 V16.5 C92.5 14.8 93.8 14 95.2 14" stroke="#94A3B8" strokeWidth="2.1" strokeLinecap="round" />

          {/* High-roof heavy commercial tractor cab */}
          <path
            d="M95.5 21.5 C95.5 19.8 96.8 18.6 98.5 18.6 H115.5 C119 18.6 121.8 20.5 123.5 23.8 L129.8 36.2 C131.2 38.8 132 41.4 132 44.4 V55 C132 56.2 131 57 129.6 57 H95.5 Z"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.72"
            strokeWidth="0.9"
          />
          {/* Cab livery roof cap & side livery slash */}
          <path
            d="M96 21.2 C96 19.9 97 19 98.4 19 H115.2 C117.6 19 119.5 19.9 120.8 21.6 L122 23.6 H96 Z"
            fill={`url(#${uid}-livery)`}
          />
          <path d="M96 42.5 H131.5 V46.8 H96 Z" fill={`url(#${uid}-livery)`} />

          {/* Tall cab window & panoramic windshield */}
          <path
            d="M100.5 25.4 H118.4 C120 25.4 121.3 26.3 122.1 27.8 L126.4 36.2 C126.9 37.1 126.2 38.2 125.2 38.2 H100.5 C99.7 38.2 99 37.5 99 36.7 V26.9 C99 26.1 99.7 25.4 100.5 25.4 Z"
            fill={`url(#${uid}-glass)`}
            stroke="#0F172A"
            strokeWidth="0.75"
          />
          <line x1="115.5" y1="25.6" x2="118.2" y2="38" stroke="#0F172A" strokeWidth="1.2" />
          <path d="M102.5 26.6 L108.5 26.6 L104 37.2 L100.8 37.2 Z" fill="#FFFFFF" fillOpacity="0.18" />

          {/* Side mirror, heavy slat grille, twin headlights, steel bumper */}
          <rect x="125.8" y="27.5" width="2.8" height="7.4" rx="1" fill="#1E293B" />
          <rect x="126.2" y="40.5" width="5.2" height="1.2" rx="0.4" fill="#334155" />
          <rect x="126.2" y="42.8" width="5.2" height="1.2" rx="0.4" fill="#334155" />
          <rect x="126.2" y="45.1" width="5.2" height="1.2" rx="0.4" fill="#334155" />
          <rect x="126.8" y="48.2" width="4.8" height="3.2" rx="0.8" fill={`url(#${uid}-headlight)`} />
          <path d="M121 52.5 H132.6 C133.4 52.5 133.8 53 133.8 53.8 V57 C133.8 57.6 133.2 58 132.4 58 H119.5 Z" fill="#1E293B" />

          {/* Tandem rear wheel wells + front steer well */}
          <path d="M11 58 A10.8 10.8 0 0 1 32.6 58 Z" fill="#0B1120" />
          <path d="M31 58 A10.8 10.8 0 0 1 52.6 58 Z" fill="#0B1120" />
          <path d="M103.5 58 A11.2 11.2 0 0 1 126 58 Z" fill="#0B1120" />

          <VehicleWheel cx={21.8} cy={58.2} r={8.8} uid={uid} />
          <VehicleWheel cx={41.8} cy={58.2} r={8.8} uid={uid} />
          <VehicleWheel cx={114.8} cy={58.2} r={9.0} uid={uid} />
        </g>
      )}

      {/* ==================== 4. MINI TRUCK (TATA ACE / PICKUP) ==================== */}
      {type === "mini_truck" && (
        <g>
          <ellipse cx="70" cy="68.5" rx="52" ry="4.4" fill={`url(#${uid}-shadow)`} />

          {/* Chassis rail */}
          <rect x="18" y="52.5" width="98" height="5" rx="1.6" fill="#1E293B" />

          {/* Stacked retail cargo cartons inside open deck */}
          <rect x="24" y="25.5" width="23" height="14" rx="1.6" fill="#D97706" fillOpacity="0.85" stroke="#92400E" strokeWidth="0.7" />
          <line x1="35.5" y1="25.8" x2="35.5" y2="33" stroke="#FEF3C7" strokeOpacity="0.65" strokeWidth="2.2" />
          <rect x="49" y="28.5" width="20" height="11" rx="1.6" fill="#F59E0B" fillOpacity="0.82" stroke="#B45309" strokeWidth="0.7" />
          <line x1="59" y1="28.8" x2="59" y2="34" stroke="#FEF3C7" strokeOpacity="0.65" strokeWidth="2" />

          {/* Protective steel headache rack behind cab */}
          <path d="M77.5 36 V22.5 H81 V36" stroke="#475569" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="77.5" y1="27.5" x2="81" y2="27.5" stroke="#475569" strokeWidth="1.3" />

          {/* Open ribbed steel pickup / mini-truck cargo bed */}
          <rect
            x="16"
            y="36"
            width="64"
            height="17.5"
            rx="2.2"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.75"
            strokeWidth="0.9"
          />
          {/* Horizontal corrugations & drop-side latches */}
          <line x1="18" y1="41.5" x2="78" y2="41.5" stroke="#CBD5E1" strokeWidth="1" />
          <line x1="18" y1="46.2" x2="78" y2="46.2" stroke="#CBD5E1" strokeWidth="1" />
          <rect x="16.4" y="49.2" width="63.2" height="3.8" rx="1" fill={`url(#${uid}-livery)`} />
          <rect x="33" y="36.2" width="1.8" height="13" fill="#94A3B8" fillOpacity="0.6" />
          <rect x="57" y="36.2" width="1.8" height="13" fill="#94A3B8" fillOpacity="0.6" />
          {/* Rear taillight */}
          <rect x="16.2" y="45.8" width="2.2" height="4.2" rx="0.6" fill="#EF4444" />

          {/* Nimble forward mini-truck cab */}
          <path
            d="M83 25 C83 23.2 84.4 22 86.2 22 H105.5 C109 22 111.8 24 113.6 27.2 L120 38.4 C121.6 41.2 122.4 44 122.4 47.2 V54.6 C122.4 56 121.2 57 119.8 57 H83 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeOpacity="0.7"
            strokeWidth="0.9"
          />
          {/* Cab top highlight */}
          <path d="M86.5 23.6 H105" stroke="#FFFFFF" strokeOpacity="0.38" strokeWidth="1.1" strokeLinecap="round" />

          {/* Smoked cab window & steeply raked windshield */}
          <path
            d="M88.5 25.4 H104.8 C107 25.4 108.8 26.6 110 28.6 L115.2 37.4 C115.7 38.2 115 39.2 114.1 39.2 H88.5 C87.7 39.2 87 38.6 87 37.8 V26.8 C87 26 87.7 25.4 88.5 25.4 Z"
            fill={`url(#${uid}-glass)`}
            stroke="#0F172A"
            strokeWidth="0.75"
          />
          <line x1="103.5" y1="25.7" x2="106.5" y2="39" stroke="#0F172A" strokeWidth="1.15" />
          <path d="M90.5 26.6 L96 26.6 L91.8 38.2 L88.8 38.2 Z" fill="#FFFFFF" fillOpacity="0.19" />

          {/* Door handle, wing mirror, grille, headlamp & bumper */}
          <rect x="89.5" y="42.5" width="4.2" height="1.6" rx="0.6" fill={p.deep} />
          <rect x="115.8" y="29.5" width="2.6" height="6.2" rx="0.9" fill="#1E293B" />
          <rect x="116.8" y="43" width="5" height="1.3" rx="0.4" fill="#0F172A" fillOpacity="0.65" />
          <rect x="116.8" y="45.2" width="5" height="1.3" rx="0.4" fill="#0F172A" fillOpacity="0.65" />
          <rect x="117.4" y="47.8" width="4.8" height="3.2" rx="0.8" fill={`url(#${uid}-headlight)`} />
          <path d="M113 52.2 H123.5 C124.2 52.2 124.6 52.7 124.6 53.5 V56.6 C124.6 57.3 124 57.8 123.2 57.8 H111.5 Z" fill="#1E293B" />

          {/* Wheel wells */}
          <path d="M25.5 58 A10.8 10.8 0 0 1 47.1 58 Z" fill="#0B1120" />
          <path d="M92.5 58 A10.8 10.8 0 0 1 114.1 58 Z" fill="#0B1120" />

          <VehicleWheel cx={36.3} cy={58.3} r={8.8} uid={uid} />
          <VehicleWheel cx={103.3} cy={58.3} r={8.8} uid={uid} />
        </g>
      )}

      {/* ==================== 5. REEFER TRUCK (COLD CHAIN) ==================== */}
      {type === "reefer_truck" && (
        <g>
          <ellipse cx="70" cy="68.5" rx="58" ry="4.6" fill={`url(#${uid}-shadow)`} />

          {/* Chassis & insulated under-skirt */}
          <rect x="14" y="51" width="104" height="6" rx="2" fill="#1E293B" />
          <rect x="50" y="52.5" width="28" height="4.8" rx="1.4" fill="#CBD5E1" stroke="#64748B" strokeWidth="0.6" />

          {/* Thick seamless insulated thermal cargo box */}
          <rect
            x="10"
            y="13"
            width="76"
            height="40"
            rx="3.8"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.68"
            strokeWidth="0.95"
          />
          <path d="M13.5 14.5 H82.5" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />

          {/* Cold-chain cyan ribbon + livery trim */}
          <path d="M10.5 39.5 H85.5 V43.2 H10.5 Z" fill={`url(#${uid}-ice)`} />
          <path
            d="M10.5 44.6 H85.5 V49.5 C85.5 51.2 84.3 52.5 82.6 52.5 H13.4 C11.7 52.5 10.5 51.2 10.5 49.5 Z"
            fill={`url(#${uid}-livery)`}
          />

          {/* Subtle vector snowflake emblem on thermal flank */}
          <g stroke="#0284C7" strokeOpacity="0.6" strokeWidth="1.1" strokeLinecap="round">
            <line x1="30" y1="21" x2="30" y2="33" />
            <line x1="24.8" y1="24" x2="35.2" y2="30" />
            <line x1="35.2" y1="24" x2="24.8" y2="30" />
            <circle cx="30" cy="27" r="1.5" fill="#E0F2FE" />
          </g>
          {/* Crisp thermal seal lines & rear stainless latch */}
          <rect x="12" y="18" width="1.8" height="19" rx="0.8" fill="#CBD5E1" />
          <rect x="10.4" y="45.8" width="2.2" height="4.6" rx="0.6" fill="#EF4444" />

          {/* Signature roof-mounted refrigeration condenser unit */}
          <path
            d="M78 13.5 C78 10.8 80 9 82.8 9 H96.5 C99.2 9 101.2 11 101.2 13.8 V19.5 C101.2 20.8 100.2 21.8 98.8 21.8 H78 Z"
            fill={`url(#${uid}-body-silver)`}
            stroke="#64748B"
            strokeWidth="0.85"
          />
          {/* Condenser intake louvers + glowing cold-status LED */}
          <line x1="87" y1="12.2" x2="97.5" y2="12.2" stroke="#475569" strokeWidth="1.1" strokeLinecap="round" />
          <line x1="87" y1="14.8" x2="97.5" y2="14.8" stroke="#475569" strokeWidth="1.1" strokeLinecap="round" />
          <line x1="87" y1="17.4" x2="97.5" y2="17.4" stroke="#475569" strokeWidth="1.1" strokeLinecap="round" />
          <circle cx="82.5" cy="14.8" r="1.6" fill="#06B6D4" />

          {/* Refrigerated cab */}
          <path
            d="M89 24.5 C89 23.4 90 22.5 91.2 22.5 H111.5 C114.2 22.5 116.5 24 118 26.5 L125.6 38.8 C127.2 41.2 128 43.8 128 46.6 V54.5 C128 56 126.8 57 125.3 57 H89 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeOpacity="0.7"
            strokeWidth="0.85"
          />
          {/* Smoked cab window */}
          <path
            d="M95 25.8 H110.6 C112.4 25.8 114 26.8 115 28.4 L120.4 37.4 C120.9 38.2 120.3 39.2 119.3 39.2 H95 C94.2 39.2 93.6 38.6 93.6 37.8 V27.2 C93.6 26.4 94.2 25.8 95 25.8 Z"
            fill={`url(#${uid}-glass)`}
            stroke="#0F172A"
            strokeWidth="0.75"
          />
          <line x1="108.5" y1="26.1" x2="111.5" y2="39" stroke="#0F172A" strokeWidth="1.2" />
          <path d="M97.5 27.1 L103 27.1 L98.5 37.8 L95.2 37.8 Z" fill="#FFFFFF" fillOpacity="0.18" />

          {/* Mirror, grille, headlamp & front bumper */}
          <rect x="122" y="29.4" width="2.8" height="6.6" rx="1" fill="#1E293B" />
          <rect x="122.5" y="42.5" width="5.2" height="1.3" rx="0.5" fill="#0F172A" fillOpacity="0.65" />
          <rect x="122.5" y="44.8" width="5.2" height="1.3" rx="0.5" fill="#0F172A" fillOpacity="0.65" />
          <rect x="123.5" y="47.4" width="4.6" height="3.2" rx="0.8" fill={`url(#${uid}-headlight)`} />
          <path d="M117 51.5 H128.8 C129.6 51.5 130 52.1 130 53 V56.5 C130 57.4 129.3 58 128.4 58 H115.5 Z" fill="#1E293B" />

          {/* Wheel wells */}
          <path d="M21 57 A12 12 0 0 1 45 57 Z" fill="#0B1120" />
          <path d="M96 57 A12 12 0 0 1 120 57 Z" fill="#0B1120" />

          <VehicleWheel cx={33} cy={57.5} r={9.5} uid={uid} />
          <VehicleWheel cx={108} cy={57.5} r={9.5} uid={uid} />
        </g>
      )}

      {/* ==================== 6. EV THREE-WHEELER ==================== */}
      {type === "ev_three_wheeler" && (
        <g>
          <ellipse cx="70" cy="68.5" rx="46" ry="4.2" fill={`url(#${uid}-shadow)`} />

          {/* Underfloor lithium battery pack with live emerald EV strip */}
          <rect x="52" y="53.5" width="32" height="5.5" rx="1.6" fill="#1E293B" stroke="#0F172A" strokeWidth="0.7" />
          <rect x="56" y="55.6" width="24" height="1.6" rx="0.8" fill="#10B981" />

          {/* Enclosed rear electric cargo cabin */}
          <rect
            x="24"
            y="18"
            width="49"
            height="36"
            rx="4"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.72"
            strokeWidth="0.9"
          />
          {/* Dynamic diagonal livery EV band */}
          <path
            d="M24.6 42.5 L72.4 36.5 V50.4 C72.4 52.2 71 53.5 69.2 53.5 H27.8 C26 53.5 24.6 52.2 24.6 50.4 Z"
            fill={`url(#${uid}-livery)`}
          />
          {/* Crisp EV lightning bolt badge */}
          <path
            d="M46.8 24.5 L42.4 31.2 H46.2 L44.6 36.6 L50.4 29.6 H46.5 Z"
            fill={p.main}
            stroke="#FFFFFF"
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
          {/* Rear taillight */}
          <rect x="24.2" y="45" width="2.2" height="4.8" rx="0.6" fill="#EF4444" />

          {/* Semi-enclosed aerodynamic driver canopy */}
          <path
            d="M73 19.5 H94.5 C98 19.5 101 21.5 102.8 24.6 L110.5 39.2 L113.5 44 C114.6 45.8 115 47.6 115 49.6 V54 C115 55.2 114 56 112.8 56 H73 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeOpacity="0.7"
            strokeWidth="0.85"
          />
          {/* Open cab cutout with rider seat & dash silhouette */}
          <path
            d="M76 23.2 H94.2 C96.4 23.2 98.4 24.4 99.6 26.4 L105.8 37.5 C106.4 38.6 105.6 40 104.3 40 H96 V51.5 H76 Z"
            fill="#1E293B"
            fillOpacity="0.88"
          />
          {/* Driver windshield glass */}
          <path
            d="M97 23.8 C98.5 24.4 99.8 25.6 100.7 27.2 L106.4 37.6 C106.9 38.4 106.2 39.4 105.2 39.4 H101.8 L96.2 24.4 Z"
            fill="#BAE6FD"
            fillOpacity="0.45"
          />
          {/* Seat & handlebar silhouette */}
          <path d="M77.5 36.5 H82.5 L83.5 47 H77.5 Z" fill="#0F172A" />
          <path d="M81 45 H89.5 V48 H81 Z" fill="#0F172A" />
          <path d="M97 38.5 L92.5 36.5" stroke="#94A3B8" strokeWidth="1.6" strokeLinecap="round" />

          {/* Front curved fender, suspension fork & round LED headlamp */}
          <path d="M95.5 57.5 A10.5 10.5 0 0 1 116.5 57.5" stroke={p.dark} strokeWidth="2.8" strokeLinecap="round" />
          <line x1="103" y1="45" x2="106" y2="59" stroke="#94A3B8" strokeWidth="2" strokeLinecap="round" />
          <circle cx="113.5" cy="45.8" r="2.7" fill={`url(#${uid}-headlight)`} stroke="#334155" strokeWidth="0.7" />
          <rect x="104.5" y="29" width="2.4" height="5.2" rx="0.8" fill="#1E293B" />

          {/* Rear wheel well */}
          <path d="M32 58.5 A10 10 0 0 1 52 58.5 Z" fill="#0B1120" />

          <VehicleWheel cx={42} cy={59} r={8.2} uid={uid} />
          <VehicleWheel cx={106} cy={59} r={8.2} uid={uid} discBrake />
        </g>
      )}

      {/* ==================== 7. TWO-WHEELER DELIVERY SCOOTER ==================== */}
      {type === "two_wheeler" && (
        <g>
          <ellipse cx="71" cy="68.5" rx="44" ry="4" fill={`url(#${uid}-shadow)`} />

          {/* Rear cargo rack bracket */}
          <path d="M36 41.5 H56 L52 46 H40 Z" fill="#334155" />

          {/* Insulated quick-commerce rear delivery box */}
          <rect
            x="27"
            y="16"
            width="29"
            height="25"
            rx="3.4"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeOpacity="0.72"
            strokeWidth="0.9"
          />
          {/* Lid seam, metallic clasp & reflective safety stripe */}
          <line x1="27.5" y1="22.8" x2="55.5" y2="22.8" stroke={p.deep} strokeWidth="1" />
          <rect x="39.5" y="21.4" width="4.2" height="3.2" rx="0.8" fill="#E2E8F0" stroke="#475569" strokeWidth="0.5" />
          <rect x="29.5" y="34.2" width="24" height="2.6" rx="1.2" fill="#FFFFFF" fillOpacity="0.88" />
          <rect x="27.4" y="27" width="2" height="5" rx="0.6" fill="#EF4444" />

          {/* Rear shock absorber spring & swingarm */}
          <line x1="51" y1="45" x2="45" y2="58.5" stroke="#94A3B8" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="47.5" y1="48" x2="50.5" y2="49.5" stroke={p.main} strokeWidth="1.2" />
          <line x1="46.3" y1="51" x2="49.3" y2="52.5" stroke={p.main} strokeWidth="1.2" />
          <path d="M44 59 L63 55.5" stroke="#475569" strokeWidth="3.2" strokeLinecap="round" />

          {/* Sculpted rider seat */}
          <path
            d="M52 38.5 C52 36.8 54 35.8 56.8 35.8 H74.5 C76.6 35.8 78 37.2 78 39.2 V41.2 H52 Z"
            fill="#1E293B"
            stroke="#0F172A"
            strokeWidth="0.7"
          />

          {/* Scooter main body fairing, step-through deck & front apron */}
          <path
            d="M42 47 C43.5 42.4 47.5 40.5 53 40.5 H75.5 C77.5 40.5 79 42.5 79.5 45 L80.5 51.5 H88.5 L92.5 34.5 C93.2 31.8 95.4 30.2 98.2 30.2 H101.2 C103.5 30.2 105.2 32 105.5 34.2 L106.8 45 C107.2 47.5 105.6 49.5 103.2 50.2 L94.5 54.5 C92.5 55.5 90.2 56 87.8 56 H64 C60.5 56 57.5 54.2 55 51.5 H43.5 C42 51.5 41.4 49 42 47 Z"
            fill={`url(#${uid}-body-white)`}
            stroke="#94A3B8"
            strokeOpacity="0.72"
            strokeWidth="0.9"
          />
          {/* Front apron livery fairing & side accent */}
          <path
            d="M95.5 31 H101 C103 31 104.6 32.6 105 34.8 L106.2 44.8 C106.5 46.8 105.1 48.5 103 49.2 L96.2 51.4 L92.8 47.8 Z"
            fill={`url(#${uid}-livery)`}
          />
          <path d="M51 44.5 H74.5 L72.5 48.2 H48.5 Z" fill={`url(#${uid}-livery)`} />
          {/* Dark textured footboard */}
          <rect x="75" y="51.5" width="16" height="2.6" rx="1" fill="#1E293B" />

          {/* Handlebar cowling, digital cluster, brake grip & mirror */}
          <path
            d="M88.5 26.5 C88.5 24.8 90 23.5 92 23.5 H99 C101.2 23.5 102.8 25 102.8 27.2 V30.5 H91 C89.5 30.5 88.5 29.5 88.5 28 Z"
            fill={`url(#${uid}-livery)`}
            stroke={p.deep}
            strokeWidth="0.75"
          />
          <line x1="89.5" y1="26.8" x2="84.2" y2="27.5" stroke="#1E293B" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M92.5 23.8 L90.2 18.8 H86.5" stroke="#334155" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          <ellipse cx="86" cy="18.8" rx="2.4" ry="1.3" fill="#1E293B" />

          {/* LED headlamp & front mudguard + telescopic fork */}
          <path d="M101.2 25.2 H103.5 C104.2 25.2 104.8 26 104.8 27 V28.8 C104.8 29.6 104 30.2 103.2 30.2 H101.2 Z" fill={`url(#${uid}-headlight)`} />
          <path d="M104 35.5 L106 36.2 V41.2 L104.4 40.6 Z" fill={`url(#${uid}-headlight)`} />
          <line x1="97" y1="47" x2="101" y2="59" stroke="#94A3B8" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M92.5 55.2 A10.5 10.5 0 0 1 110.2 54.5" stroke={p.main} strokeWidth="2.6" strokeLinecap="round" />

          {/* Scooter wheels */}
          <VehicleWheel cx={44.5} cy={59.2} r={8.0} uid={uid} discBrake />
          <VehicleWheel cx={101.5} cy={59.2} r={8.0} uid={uid} discBrake />
        </g>
      )}
    </svg>
  );
}

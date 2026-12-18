"use client";

import React, { useId, useMemo } from "react";
import { decodePolyline } from "./fleet-dispatch-map";
import type { FleetTripStatus, FleetTripStopDto } from "./types";

export type FleetRouteSparkmapProps = {
  stops: FleetTripStopDto[];
  polyline?: string | null;
  status: FleetTripStatus;
  vehiclePos?: { lat: number; lng: number } | null;
  className?: string;
};

type Point2D = {
  x: number;
  y: number;
};

type Coord = {
  lat: number;
  lng: number;
};

const WIDTH = 84;
const HEIGHT = 44;
const PAD_X = 10;
const PAD_Y = 8;

function isFiniteCoord(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
  );
}

function getStatusColors(status: FleetTripStatus): {
  primary: string;
  completed: string;
  glow: string;
  dashed: boolean;
} {
  switch (status) {
    case "completed":
      return {
        primary: "#10B981",
        completed: "#10B981",
        glow: "#10B981",
        dashed: false,
      };
    case "in_transit":
      return {
        primary: "#6D28D9",
        completed: "#10B981",
        glow: "#7C3AED",
        dashed: false,
      };
    case "delayed":
      return {
        primary: "#D97706",
        completed: "#F59E0B",
        glow: "#F59E0B",
        dashed: false,
      };
    case "on_hold":
    case "planned":
    case "cancelled":
    default:
      return {
        primary: "#64748B",
        completed: "#64748B",
        glow: "#64748B",
        dashed: true,
      };
  }
}

export function FleetRouteSparkmap({
  stops,
  polyline,
  status,
  vehiclePos,
  className,
}: FleetRouteSparkmapProps) {
  const rawId = useId();
  const uid = `sm${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const palette = getStatusColors(status);

  const geometry = useMemo(() => {
    const orderedStops = [...(stops ?? [])].sort((a, b) => a.sequence - b.sequence);
    const validStops = orderedStops.filter((s) => isFiniteCoord(s.lat, s.lng));
    const decoded = polyline ? decodePolyline(polyline) : [];
    const hasVehicle = Boolean(vehiclePos && isFiniteCoord(vehiclePos.lat, vehiclePos.lng));
    const validVehicle: Coord | null = hasVehicle
      ? { lat: vehiclePos!.lat, lng: vehiclePos!.lng }
      : null;

    const rawRoute: Coord[] =
      decoded.length >= 2
        ? decoded
        : validStops.map((s) => ({ lat: s.lat as number, lng: s.lng as number }));

    // Gather all coords for bounding box normalization
    const allCoords: Coord[] = [...rawRoute];
    for (const s of validStops) {
      allCoords.push({ lat: s.lat as number, lng: s.lng as number });
    }
    if (validVehicle) {
      allCoords.push(validVehicle);
    }

    if (allCoords.length === 0) {
      return { empty: true as const };
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const c of allCoords) {
      if (c.lat < minLat) minLat = c.lat;
      if (c.lat > maxLat) maxLat = c.lat;
      if (c.lng < minLng) minLng = c.lng;
      if (c.lng > maxLng) maxLng = c.lng;
    }

    const midLat = (minLat + maxLat) / 2;
    const midLng = (minLng + maxLng) / 2;
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));

    const spanLat = Math.max(0.002, maxLat - minLat);
    const spanLng = Math.max(0.002, (maxLng - minLng) * cosLat);

    const usableW = WIDTH - PAD_X * 2;
    const usableH = HEIGHT - PAD_Y * 2;
    const scale = Math.min(usableW / spanLng, usableH / spanLat);

    const project = (c: Coord): Point2D => ({
      x: WIDTH / 2 + (c.lng - midLng) * cosLat * scale,
      y: HEIGHT / 2 - (c.lat - midLat) * scale,
    });

    const routePoints = rawRoute.map(project);
    const stopDots = validStops.map((s) => ({
      id: s.id,
      status: s.status,
      point: project({ lat: s.lat as number, lng: s.lng as number }),
    }));
    const vehiclePoint = validVehicle ? project(validVehicle) : null;

    // Split route into completed prefix & upcoming suffix around vehicle position
    let completedPoints: Point2D[] = [];
    let upcomingPoints: Point2D[] = routePoints;

    if (status === "completed") {
      completedPoints = routePoints;
      upcomingPoints = [];
    } else if (validVehicle && rawRoute.length >= 2) {
      let bestIdx = 0;
      let bestDistSq = Infinity;
      for (let i = 0; i < rawRoute.length; i++) {
        const dLat = rawRoute[i].lat - validVehicle.lat;
        const dLng = rawRoute[i].lng - validVehicle.lng;
        const distSq = dLat * dLat + dLng * dLng;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestIdx = i;
        }
      }
      if (bestIdx > 0 && bestIdx < routePoints.length - 1 && vehiclePoint) {
        completedPoints = [...routePoints.slice(0, bestIdx + 1), vehiclePoint];
        upcomingPoints = [vehiclePoint, ...routePoints.slice(bestIdx)];
      } else if (bestIdx >= routePoints.length - 1) {
        completedPoints = routePoints;
        upcomingPoints = [];
      }
    }

    const toPointsAttr = (pts: Point2D[]) =>
      pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    return {
      empty: false as const,
      fullAttr: toPointsAttr(routePoints),
      completedAttr: toPointsAttr(completedPoints),
      upcomingAttr: toPointsAttr(upcomingPoints),
      hasFull: routePoints.length >= 2,
      hasCompleted: completedPoints.length >= 2,
      hasUpcoming: upcomingPoints.length >= 2,
      stopDots,
      vehiclePoint,
    };
  }, [stops, polyline, status, vehiclePos]);

  return (
    <div
      className={`relative h-[44px] w-[84px] shrink-0 overflow-hidden rounded-lg border border-line/70 bg-surface-2/60 text-ink ${
        className ?? ""
      }`}
      title={
        stops.length > 0
          ? `${stops.length} stop${stops.length === 1 ? "" : "s"} · ${status.replace("_", " ")}`
          : "Route preview"
      }
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width={WIDTH}
        height={HEIGHT}
        className="block h-full w-full"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={palette.glow} stopOpacity="0.6" />
            <stop offset="100%" stopColor={palette.glow} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle cartographic gridlines */}
        <g stroke="currentColor" strokeOpacity="0.08" strokeWidth="0.75">
          <line x1="0" y1="14.5" x2={WIDTH} y2="14.5" />
          <line x1="0" y1="29.5" x2={WIDTH} y2="29.5" />
          <line x1="21" y1="0" x2="21" y2={HEIGHT} />
          <line x1="42" y1="0" x2="42" y2={HEIGHT} />
          <line x1="63" y1="0" x2="63" y2={HEIGHT} />
        </g>

        {geometry.empty ? (
          /* Tasteful subtle baseline preview when no geocoded stops exist yet */
          <g opacity="0.55">
            <path
              d="M 14 29 Q 36 14 70 19"
              fill="none"
              stroke={palette.primary}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeDasharray="3 3"
            />
            <circle cx="14" cy="29" r="2.1" fill={palette.primary} />
            <circle
              cx="70"
              cy="19"
              r="2.1"
              fill="var(--surface, #ffffff)"
              stroke={palette.primary}
              strokeWidth="1.3"
            />
          </g>
        ) : (
          <g>
            {/* Soft route casing */}
            {geometry.hasFull && (
              <polyline
                points={geometry.fullAttr}
                fill="none"
                stroke={palette.primary}
                strokeOpacity="0.16"
                strokeWidth="4.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Completed leg */}
            {geometry.hasCompleted && (
              <polyline
                points={geometry.completedAttr}
                fill="none"
                stroke={palette.completed}
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Upcoming / primary leg */}
            {geometry.hasUpcoming && (
              <polyline
                points={geometry.upcomingAttr}
                fill="none"
                stroke={palette.primary}
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={palette.dashed ? "3 2.5" : undefined}
              />
            )}

            {/* Crisp tiny hollow / filled stop dots */}
            {geometry.stopDots.map((stop) => {
              const isDone = stop.status === "completed" || stop.status === "skipped";
              const isActive =
                stop.status === "en_route" ||
                stop.status === "arrived" ||
                stop.status === "delayed";
              const dotStroke = stop.status === "delayed" ? "#D97706" : palette.primary;

              if (isDone) {
                return (
                  <circle
                    key={stop.id}
                    cx={stop.point.x}
                    cy={stop.point.y}
                    r="2.1"
                    fill={palette.completed}
                    stroke="var(--surface, #ffffff)"
                    strokeWidth="0.8"
                  />
                );
              }
              if (isActive) {
                return (
                  <g key={stop.id}>
                    <circle
                      cx={stop.point.x}
                      cy={stop.point.y}
                      r="3.4"
                      fill={dotStroke}
                      fillOpacity="0.22"
                    />
                    <circle
                      cx={stop.point.x}
                      cy={stop.point.y}
                      r="2.0"
                      fill="var(--surface, #ffffff)"
                      stroke={dotStroke}
                      strokeWidth="1.35"
                    />
                  </g>
                );
              }
              return (
                <circle
                  key={stop.id}
                  cx={stop.point.x}
                  cy={stop.point.y}
                  r="1.9"
                  fill="var(--surface, #ffffff)"
                  stroke={palette.primary}
                  strokeWidth="1.2"
                />
              );
            })}

            {/* Glowing current vehicle position indicator dot */}
            {geometry.vehiclePoint && (
              <g>
                <circle
                  cx={geometry.vehiclePoint.x}
                  cy={geometry.vehiclePoint.y}
                  r="6.2"
                  fill={`url(#${uid}-glow)`}
                />
                <circle
                  cx={geometry.vehiclePoint.x}
                  cy={geometry.vehiclePoint.y}
                  r="3.4"
                  fill={palette.glow}
                  fillOpacity="0.3"
                />
                <circle
                  cx={geometry.vehiclePoint.x}
                  cy={geometry.vehiclePoint.y}
                  r="2.4"
                  fill={palette.primary}
                  stroke="#FFFFFF"
                  strokeWidth="1.15"
                />
              </g>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}

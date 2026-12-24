"use client";

import {
  Bike,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  Navigation,
  Package,
  Phone,
  ShieldCheck,
  ShoppingBag,
  Store,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { formatDriverVehicle, getOrderStatusMeta } from "../lib/order-status";

export interface LiveOrderMapProps {
  storeLat: number;
  storeLng: number;
  storeName: string;
  storeAddress?: string | null;
  customerLat?: number | null;
  customerLng?: number | null;
  customerAddress?: string | null;
  driverLat?: number | null;
  driverLng?: number | null;
  orderNumber: string;
  orderStatus: string; // awaiting_payment, placed, accepted, packing, partner_assigned, ready, out_for_delivery, arrived, delivered, cancelled, rejected, voided
  fulfillment?: string; // delivery, pickup
  deliveryStaffName?: string | null;
  deliveryStaffPhone?: string | null;
  maskedCallingEnabled?: boolean;
  canCallDriver?: boolean;
  brandCallerId?: string | null;
  callingDriver?: boolean;
  onCallDriver?: () => void;
  deliveryVehicleType?: string | null;
  deliveryVehicleNumber?: string | null;
  googleMapsApiKey?: string | null;
  liveLocationUrl?: string | null;
  brandPrimaryColor?: string;
  heightClass?: string;
  showDetails?: boolean;
  hideHeader?: boolean;
  allowWhatsapp?: boolean;
}

// Calculate straight-line distance in km via Haversine formula
function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function LiveOrderMap({
  storeLat,
  storeLng,
  storeName,
  storeAddress,
  customerLat,
  customerLng,
  customerAddress,
  driverLat,
  driverLng,
  orderNumber,
  orderStatus,
  fulfillment = "delivery",
  deliveryStaffName,
  deliveryStaffPhone,
  maskedCallingEnabled = false,
  canCallDriver = false,
  brandCallerId,
  callingDriver = false,
  onCallDriver,
  deliveryVehicleType,
  deliveryVehicleNumber,
  googleMapsApiKey,
  liveLocationUrl,
  brandPrimaryColor = "#0c831f",
  heightClass = "h-72 sm:h-80",
  showDetails = true,
  hideHeader = false,
}: LiveOrderMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [googleMapLoaded, setGoogleMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(false);

  const statusMeta = getOrderStatusMeta(orderStatus);
  const hasCustGps = typeof customerLat === "number" && typeof customerLng === "number" && Number.isFinite(customerLat) && Number.isFinite(customerLng);
  const safeCustLat = hasCustGps ? (customerLat as number) : storeLat + 0.012;
  const safeCustLng = hasCustGps ? (customerLng as number) : storeLng + 0.015;
  const hasDriverGps =
    typeof driverLat === "number" &&
    typeof driverLng === "number" &&
    Number.isFinite(driverLat) &&
    Number.isFinite(driverLng) &&
    (Math.abs(driverLat) > 0.0001 || Math.abs(driverLng) > 0.0001);
  const vehicleBadge = formatDriverVehicle(deliveryVehicleType, deliveryVehicleNumber);

  const activeOriginLat = hasDriverGps ? (driverLat as number) : storeLat;
  const activeOriginLng = hasDriverGps ? (driverLng as number) : storeLng;
  const distanceKm = calculateDistanceKm(activeOriginLat, activeOriginLng, safeCustLat, safeCustLng);
  // Estimate time: avg 20 km/h in city plus 4 min buffer
  const estMins = statusMeta.key === "arrived" ? 1 : Math.max(5, Math.round((distanceKm / 20) * 60 + 4));

  // Turn-by-turn Google Maps direction URL
  const directionsUrl = liveLocationUrl || `https://www.google.com/maps/dir/?api=1&origin=${storeLat},${storeLng}&destination=${safeCustLat},${safeCustLng}&travelmode=driving`;

  // Dynamically load Google Maps if API key is provided
  useEffect(() => {
    const key = googleMapsApiKey?.trim();
    if (!key) {
      setGoogleMapLoaded(false);
      return;
    }

    if (typeof window === "undefined") return;

    // Check if google maps already loaded
    if ((window as any).google?.maps) {
      setGoogleMapLoaded(true);
      return;
    }

    const scriptId = "selfx-google-maps-script";
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=geometry`;
      script.async = true;
      script.defer = true;
      script.onload = () => setGoogleMapLoaded(true);
      script.onerror = () => {
        setMapError(true);
        setGoogleMapLoaded(false);
      };
      document.head.appendChild(script);
    } else {
      script.addEventListener("load", () => setGoogleMapLoaded(true));
    }
  }, [googleMapsApiKey]);

  // Initialize real Google Map if API key is available
  useEffect(() => {
    if (!googleMapLoaded || !mapRef.current) return;
    const google = (window as any).google;
    if (!google?.maps) return;

    try {
      const map = new google.maps.Map(mapRef.current, {
        center: { lat: (storeLat + safeCustLat) / 2, lng: (storeLng + safeCustLng) / 2 },
        zoom: 14,
        disableDefaultUI: false,
        zoomControl: true,
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: true,
        styles: [
          { featureType: "poi", elementType: "labels", stylers: [{ visibility: "off" }] },
          { featureType: "transit", elementType: "labels", stylers: [{ visibility: "off" }] },
        ],
      });

      // Professional SVG Store Pin (Orange with store badge)
      const storeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="46" viewBox="0 0 38 46" fill="none">
        <defs>
          <filter id="s" x="0" y="0" width="38" height="46" filterUnits="userSpaceOnUse">
            <feDropShadow dx="0" dy="3" stdDeviation="2" flood-color="#000" flood-opacity="0.3"/>
          </filter>
        </defs>
        <g filter="url(#s)">
          <path d="M19 40C19 40 33 25.5 33 16.5C33 8.768 26.732 2.5 19 2.5C11.268 2.5 5 8.768 5 16.5C5 25.5 19 40 19 40Z" fill="#ea580c"/>
          <circle cx="19" cy="16.5" r="10.5" fill="#ffffff"/>
          <path d="M14 14h10l-1 6h-8l-1-6zm2 6h6v2h-6v-2z" fill="#ea580c"/>
        </g>
      </svg>`;

      // Professional Destination Pin (Dark slate teardrop with emerald core & white ring)
      const customerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="46" viewBox="0 0 38 46" fill="none">
        <defs>
          <filter id="c" x="0" y="0" width="38" height="46" filterUnits="userSpaceOnUse">
            <feDropShadow dx="0" dy="3" stdDeviation="2" flood-color="#000" flood-opacity="0.35"/>
          </filter>
        </defs>
        <g filter="url(#c)">
          <path d="M19 40C19 40 33 25.5 33 16.5C33 8.768 26.732 2.5 19 2.5C11.268 2.5 5 8.768 5 16.5C5 25.5 19 40 19 40Z" fill="#0f172a"/>
          <circle cx="19" cy="16.5" r="10.5" fill="#10b981"/>
          <circle cx="19" cy="16.5" r="4.5" fill="#ffffff"/>
        </g>
      </svg>`;

      // Professional Rider Pin (Emerald circle with white scooter)
      const riderSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none">
        <defs>
          <filter id="r" x="0" y="0" width="44" height="44" filterUnits="userSpaceOnUse">
            <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#000" flood-opacity="0.3"/>
          </filter>
        </defs>
        <g filter="url(#r)">
          <circle cx="22" cy="22" r="17" fill="#10b981" stroke="#ffffff" stroke-width="2.5"/>
          <circle cx="16" cy="25" r="2.5" stroke="#ffffff" stroke-width="1.8" fill="none"/>
          <circle cx="28" cy="25" r="2.5" stroke="#ffffff" stroke-width="1.8" fill="none"/>
          <path d="M18.5 25H22L24.5 18H28" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
      </svg>`;

      // Store Marker with Professional SVG Pin
      new google.maps.Marker({
        position: { lat: storeLat, lng: storeLng },
        map,
        title: storeName,
        icon: {
          url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(storeSvg),
          scaledSize: new google.maps.Size(38, 46),
          anchor: new google.maps.Point(19, 40),
        },
      });

      // Customer Marker with Professional Destination Pin
      new google.maps.Marker({
        position: { lat: safeCustLat, lng: safeCustLng },
        map,
        title: "Your Delivery Location",
        icon: {
          url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(customerSvg),
          scaledSize: new google.maps.Size(38, 46),
          anchor: new google.maps.Point(19, 40),
        },
      });

      // Rider Marker on BOTH out_for_delivery AND arrived (using real persisted driver GPS when available)
      const showRiderPin = statusMeta.isRiderActive || hasDriverGps;
      const riderPos = hasDriverGps
        ? { lat: driverLat as number, lng: driverLng as number }
        : statusMeta.key === "arrived"
          ? {
              lat: storeLat + (safeCustLat - storeLat) * 0.94,
              lng: storeLng + (safeCustLng - storeLng) * 0.94,
            }
          : {
              lat: storeLat + (safeCustLat - storeLat) * 0.65,
              lng: storeLng + (safeCustLng - storeLng) * 0.65,
            };

      if (showRiderPin && !statusMeta.isTerminal) {
        new google.maps.Marker({
          position: riderPos,
          map,
          title: deliveryStaffName ? `Rider: ${deliveryStaffName}` : "Delivery Partner",
          icon: {
            url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(riderSvg),
            scaledSize: new google.maps.Size(44, 44),
            anchor: new google.maps.Point(22, 22),
          },
        });
      }

      // Route Polyline (connect through live driver position when available)
      const routePath =
        showRiderPin && hasDriverGps && !statusMeta.isTerminal
          ? [
              { lat: storeLat, lng: storeLng },
              riderPos,
              { lat: safeCustLat, lng: safeCustLng },
            ]
          : [
              { lat: storeLat, lng: storeLng },
              { lat: safeCustLat, lng: safeCustLng },
            ];
      const routeLine = new google.maps.Polyline({
        path: routePath,
        geodesic: true,
        strokeColor: brandPrimaryColor || "#0c831f",
        strokeOpacity: 0.85,
        strokeWeight: 4,
      });
      routeLine.setMap(map);

      // Fit bounds
      const bounds = new google.maps.LatLngBounds();
      bounds.extend({ lat: storeLat, lng: storeLng });
      bounds.extend({ lat: safeCustLat, lng: safeCustLng });
      if (showRiderPin && !statusMeta.isTerminal) {
        bounds.extend(riderPos);
      }
      map.fitBounds(bounds, 50);
    } catch {
      setMapError(true);
    }
  }, [googleMapLoaded, storeLat, storeLng, safeCustLat, safeCustLng, driverLat, driverLng, hasDriverGps, statusMeta.isRiderActive, statusMeta.isTerminal, statusMeta.key, deliveryStaffName, brandPrimaryColor]);

  const isOutForDelivery = statusMeta.key === "out_for_delivery";
  const isArrived = statusMeta.key === "arrived";
  const isRiderVisible = (isOutForDelivery || isArrived || hasDriverGps) && !statusMeta.isTerminal;
  const isDelivered = statusMeta.key === "delivered";
  const isPacking = statusMeta.key === "packing";
  const isPartnerOrReady = statusMeta.key === "partner_assigned" || statusMeta.key === "ready";
  const isConfirmed = statusMeta.key === "accepted";

  // Vector radar rider position (0..1 along route)
  const radarRiderPct = (() => {
    if (isArrived) return 80;
    if (hasDriverGps) {
      const totalDist = calculateDistanceKm(storeLat, storeLng, safeCustLat, safeCustLng);
      const remDist = calculateDistanceKm(driverLat as number, driverLng as number, safeCustLat, safeCustLng);
      if (totalDist > 0.05) {
        const progress = Math.max(0.15, Math.min(0.88, 1 - remDist / totalDist));
        return Math.round(24 + progress * 54);
      }
    }
    return 50;
  })();

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs">
      {/* Live Status Header Strip (Instamart / Blinkit Standard) */}
      {!hideHeader && showDetails && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-[#fbfcfb] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-xs"
              style={{ backgroundColor: brandPrimaryColor }}
            >
              {isDelivered ? (
                <CheckCircle2 size={18} />
              ) : isOutForDelivery || isArrived ? (
                <Bike size={18} className="animate-bounce" />
              ) : (
                <Clock size={18} />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  {isOutForDelivery
                    ? `Out for Delivery · ~${estMins} mins`
                    : statusMeta.heroTitle}
                </h4>
                {!statusMeta.isTerminal ? (
                  <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
                ) : null}
              </div>
              <p className="text-[11px] font-medium text-slate-500">
                Order #{orderNumber} · {distanceKm} km away
                {hasDriverGps ? " · Live GPS" : ""}
              </p>
            </div>
          </div>

          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition"
          >
            <Navigation size={13} style={{ color: brandPrimaryColor }} />
            <span>Open in Google Maps</span>
            <ExternalLink size={11} className="text-slate-400" />
          </a>
        </div>
      )}

      {/* Map Canvas Viewport */}
      <div className={`relative w-full ${heightClass} bg-slate-900 overflow-hidden`}>
        {/* Real Google Map Container (when loaded) */}
        {googleMapLoaded && !mapError ? (
          <div ref={mapRef} className="h-full w-full" />
        ) : (
          /* High-Fidelity Vector Radar Map Fallback */
          <div className="relative h-full w-full bg-[#0a1120] p-4 flex flex-col justify-between select-none">
            {/* Grid Pattern Background */}
            <div
              className="absolute inset-0 opacity-20 pointer-events-none"
              style={{
                backgroundImage:
                  "linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)",
                backgroundSize: "32px 32px",
              }}
            />

            {/* Radar Pulse Wave Animation */}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full border border-emerald-500/20 animate-ping pointer-events-none" />
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 rounded-full border border-emerald-500/30 pointer-events-none" />

            {/* SVG Interactive Route Path */}
            <svg className="absolute inset-0 h-full w-full pointer-events-none" preserveAspectRatio="none" viewBox="0 0 100 100">
              <defs>
                <linearGradient id="routeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#10b981" />
                  <stop offset="100%" stopColor="#6366f1" />
                </linearGradient>
              </defs>
              {/* Route line */}
              <path
                d="M 22 75 Q 45 35 78 28"
                fill="none"
                stroke="url(#routeGrad)"
                strokeWidth="2.5"
                strokeDasharray="4 3"
                className="animate-pulse"
              />
            </svg>

            {/* Store Origin Pin (Bottom Left) */}
            <div className="absolute bottom-6 left-6 z-10 flex items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg ring-4 ring-emerald-500/30">
                <Store size={18} />
              </div>
              <div className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white border border-slate-700 shadow-md">
                <div className="text-emerald-400 text-[10px] uppercase font-bold tracking-wider">Dispatch Store</div>
                <div className="truncate max-w-[130px]">{storeName}</div>
              </div>
            </div>

            {/* Moving Delivery Rider (Along route — visible on BOTH out_for_delivery AND arrived) */}
            {isRiderVisible && (
              <div
                className="absolute -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center transition-all duration-700"
                style={{
                  left: `${radarRiderPct}%`,
                  top: `${Math.round(74 - ((radarRiderPct - 24) / 54) * 44)}%`,
                }}
              >
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-full text-white shadow-xl ring-4 ring-orange-500/40 animate-pulse"
                  style={{ backgroundColor: brandPrimaryColor }}
                >
                  <Bike size={20} />
                </div>
                <span className="mt-1 rounded-full bg-white px-2 py-0.5 text-[9px] font-bold text-slate-800 shadow-sm border border-slate-200 whitespace-nowrap">
                  {isArrived ? "Rider Arrived" : hasDriverGps ? "Live Rider GPS" : "Rider En Route"}
                </span>
              </div>
            )}

            {/* Customer Drop-off Pin (Top Right) */}
            <div className="absolute top-6 right-6 z-10 flex items-center gap-2 flex-row-reverse">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#c84a0a] text-white shadow-lg ring-4 ring-orange-500/30">
                <MapPin size={18} />
              </div>
              <div className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white border border-slate-700 shadow-md text-right">
                <div className="text-orange-300 text-[10px] uppercase font-bold tracking-wider">Your Location</div>
                <div className="truncate max-w-[140px]">{customerAddress || "GPS Pinned Drop-off"}</div>
              </div>
            </div>

            {/* Live GPS Radar Floating Badge */}
            <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5 rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-slate-200 border border-slate-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
              <span>Live GPS Radar · ~{estMins} mins ETA</span>
            </div>
          </div>
        )}
      </div>

      {/* Driver & Delivery Information Card */}
      {showDetails && (
        <div className="p-4 sm:p-5 space-y-4">
          {/* Driver Contact & Verification */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 font-semibold text-sm">
                {deliveryStaffName ? deliveryStaffName.charAt(0).toUpperCase() : "D"}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-900">
                    {deliveryStaffName || "Assigning Delivery Partner"}
                  </span>
                  {deliveryStaffName ? (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-800">
                      <ShieldCheck size={10} />
                      Verified
                    </span>
                  ) : null}
                  {vehicleBadge ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      <Bike size={10} className="text-slate-500" />
                      {vehicleBadge}
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] text-slate-500">
                  {statusMeta.isTerminal
                    ? "Contactless sanitized delivery"
                    : maskedCallingEnabled || (canCallDriver && !deliveryStaffPhone)
                      ? brandCallerId?.trim() || "Company Delivery Line (Number Protected)"
                      : deliveryStaffPhone
                        ? `Phone: ${deliveryStaffPhone}`
                        : "Contactless sanitized delivery"}
                </p>
              </div>
            </div>

            {!statusMeta.isTerminal &&
              (maskedCallingEnabled || (canCallDriver && !deliveryStaffPhone) ? (
                onCallDriver ? (
                  <button
                    type="button"
                    disabled={callingDriver}
                    onClick={onCallDriver}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-700 disabled:opacity-60 transition cursor-pointer"
                  >
                    <Phone size={12} />
                    <span>{callingDriver ? "Connecting…" : "Call Delivery Partner"}</span>
                  </button>
                ) : null
              ) : deliveryStaffPhone ? (
                onCallDriver ? (
                  <button
                    type="button"
                    disabled={callingDriver}
                    onClick={onCallDriver}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-700 disabled:opacity-60 transition cursor-pointer"
                  >
                    <Phone size={12} />
                    <span>{callingDriver ? "Connecting…" : "Call Delivery Partner"}</span>
                  </button>
                ) : (
                  <a
                    href={`tel:${deliveryStaffPhone.replace(/\D/g, "")}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-emerald-700 transition"
                  >
                    <Phone size={12} />
                    <span>Call Delivery Partner</span>
                  </a>
                )
              ) : null)}
          </div>

          {/* 5-Step Status Progress Tracker */}
          {statusMeta.isNegative ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700">
              {statusMeta.heroTitle} · {statusMeta.subtitle}
            </div>
          ) : (
            <div className="pt-2">
              <div className="grid grid-cols-5 gap-1.5 text-center">
                {[
                  { key: "placed", label: "Placed", active: statusMeta.stepIndex >= 0 },
                  { key: "accepted", label: "Confirmed", active: statusMeta.stepIndex >= 1 },
                  { key: "packing", label: "Packing", active: statusMeta.stepIndex >= 2 },
                  { key: "out_for_delivery", label: isArrived ? "Arrived" : "On the way", active: statusMeta.stepIndex >= 4 },
                  { key: "delivered", label: "Delivered", active: isDelivered },
                ].map((step, idx) => (
                  <div key={step.key} className="flex flex-col items-center">
                    <div
                      className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold transition ${
                        step.active
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-slate-100 text-slate-400 border border-slate-200"
                      }`}
                    >
                      {step.active ? "✓" : idx + 1}
                    </div>
                    <span
                      className={`mt-1 text-[10px] font-semibold ${
                        step.active ? "text-slate-900" : "text-slate-400"
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                ))}
              </div>
              {/* Progress line */}
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-700 ease-out"
                  style={{
                    backgroundColor: brandPrimaryColor,
                    width: isDelivered
                      ? "100%"
                      : isOutForDelivery || isArrived
                        ? "80%"
                        : isPartnerOrReady
                          ? "60%"
                          : isPacking
                            ? "45%"
                            : isConfirmed
                              ? "25%"
                              : "10%",
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

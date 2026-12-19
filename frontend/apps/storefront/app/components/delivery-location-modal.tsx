"use client";

import {
  ArrowLeft,
  Briefcase,
  ChevronRight,
  Crosshair,
  Home,
  Loader2,
  MapPin,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SavedCustomerAddress } from "../live-shop";

export interface DeliveryLocationResult {
  address: string;
  landmark: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  liveLocationUrl: string | null;
  label: string;
  saveToList?: boolean;
}

type SearchPrediction = {
  id: string;
  placeId?: string;
  primary: string;
  secondary: string;
  fullAddress: string;
  pincode: string;
  landmark?: string;
  lat: number | null;
  lng: number | null;
};

type GoogleWindow = Window & {
  google?: {
    maps?: {
      Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
        getCenter: () => { lat: () => number; lng: () => number } | null;
        setCenter: (pos: { lat: number; lng: number }) => void;
        setZoom: (z: number) => void;
        getZoom: () => number;
        addListener: (ev: string, fn: () => void) => { remove: () => void };
      };
      Geocoder: new () => {
        geocode: (
          req: { location?: { lat: number; lng: number }; address?: string },
          cb: (results: Array<{
            formatted_address?: string;
            geometry?: { location?: { lat: () => number; lng: () => number } };
            address_components?: Array<{ long_name: string; types: string[] }>;
          }> | null, status: string) => void,
        ) => void;
      };
    };
  };
};

let googleMapsPromise: Promise<void> | null = null;

function ensureGoogleMapsLoaded(apiKey: string): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("SSR"));
  const gw = window as unknown as GoogleWindow;
  if (gw.google?.maps) return Promise.resolve();
  if (googleMapsPromise) return googleMapsPromise;

  googleMapsPromise = new Promise((resolve, reject) => {
    const scriptId = "selfx-gmaps-location-script";
    const existing = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Maps load failed")));
      return;
    }
    const script = document.createElement("script");
    script.id = scriptId;
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Maps script error"));
    document.head.appendChild(script);
  });

  return googleMapsPromise;
}

function latLngToWorldTile(lat: number, lng: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lng + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function worldTileToLatLng(x: number, y: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const lng = (x / n) * 360 - 180;
  const nLat = Math.PI - (2 * Math.PI * y) / n;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(nLat) - Math.exp(-nLat)));
  return {
    lat: Math.max(-85, Math.min(85, lat)),
    lng: Math.max(-180, Math.min(180, lng)),
  };
}

function InteractiveOsmPinMap({
  lat,
  lng,
  zoom,
  onCommitCenter,
  onZoomChange,
}: {
  lat: number;
  lng: number;
  zoom: number;
  onCommitCenter: (newLat: number, newLng: number) => void;
  onZoomChange: (nextZoom: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const dragStartRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 420, h: 340 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setViewport({ w: el.clientWidth || 420, h: el.clientHeight || 340 });
    };
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const centerTile = useMemo(() => latLngToWorldTile(lat, lng, zoom), [lat, lng, zoom]);
  const nTiles = Math.pow(2, zoom);

  const effX = centerTile.x - dragOffset.dx / 256;
  const effY = centerTile.y - dragOffset.dy / 256;

  const baseTileX = Math.floor(effX);
  const baseTileY = Math.floor(effY);
  const fracX = effX - baseTileX;
  const fracY = effY - baseTileY;

  const originLeft = viewport.w / 2 - fracX * 256;
  const originTop = viewport.h / 2 - fracY * 256;

  const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      const ty = baseTileY + dy;
      if (ty < 0 || ty >= nTiles) continue;
      const wrappedX = (((baseTileX + dx) % nTiles) + nTiles) % nTiles;
      tiles.push({
        key: `${zoom}-${wrappedX}-${ty}`,
        url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
        left: originLeft + dx * 256,
        top: originTop + dy * 256,
      });
    }
  }

  const finishDrag = (dx: number, dy: number) => {
    dragStartRef.current = null;
    setDragOffset({ dx: 0, dy: 0 });
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
    const moved = worldTileToLatLng(centerTile.x - dx / 256, centerTile.y - dy / 256, zoom);
    onCommitCenter(moved.lat, moved.lng);
  };

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragStartRef.current = { clientX: e.clientX, clientY: e.clientY };
      }}
      onPointerMove={(e) => {
        if (!dragStartRef.current) return;
        setDragOffset({
          dx: e.clientX - dragStartRef.current.clientX,
          dy: e.clientY - dragStartRef.current.clientY,
        });
      }}
      onPointerUp={(e) => {
        if (!dragStartRef.current) return;
        const dx = e.clientX - dragStartRef.current.clientX;
        const dy = e.clientY - dragStartRef.current.clientY;
        e.currentTarget.releasePointerCapture(e.pointerId);
        finishDrag(dx, dy);
      }}
      onPointerCancel={() => {
        dragStartRef.current = null;
        setDragOffset({ dx: 0, dy: 0 });
      }}
      className="relative h-full w-full cursor-grab active:cursor-grabbing select-none overflow-hidden bg-slate-100 touch-none"
    >
      {tiles.map((t) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={t.key}
          src={t.url}
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            left: `${t.left}px`,
            top: `${t.top}px`,
            width: "256px",
            height: "256px",
            maxWidth: "none",
          }}
        />
      ))}

      {/* Zoom + / - Controls (Image 7 bottom-right) */}
      <div className="absolute right-3 bottom-3 z-20 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-md">
        <button
          type="button"
          onClick={() => onZoomChange(Math.min(19, zoom + 1))}
          aria-label="Zoom in"
          className="flex size-9 cursor-pointer items-center justify-center text-slate-700 hover:bg-slate-50 border-b border-slate-200"
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(5, zoom - 1))}
          aria-label="Zoom out"
          className="flex size-9 cursor-pointer items-center justify-center text-slate-700 hover:bg-slate-50"
        >
          <Minus size={16} />
        </button>
      </div>
    </div>
  );
}

export function DeliveryLocationModal({
  open,
  onClose,
  brandPrimaryColor,
  googleMapsApiKey,
  initialAddress,
  initialLandmark,
  initialPincode,
  initialLat,
  initialLng,
  storeLat,
  storeLng,
  initialLabel,
  savedAddresses,
  selectedAddressId,
  onSelectSavedAddress,
  onDeleteSavedAddress,
  onConfirmLocation,
  required = false,
}: {
  open: boolean;
  onClose: () => void;
  brandPrimaryColor: string;
  googleMapsApiKey?: string | null;
  initialAddress: string;
  initialLandmark: string;
  initialPincode: string;
  initialLat: number | null;
  initialLng: number | null;
  storeLat: number | null;
  storeLng: number | null;
  initialLabel: string;
  savedAddresses: SavedCustomerAddress[];
  selectedAddressId: string | null;
  onSelectSavedAddress: (addr: SavedCustomerAddress) => void;
  onDeleteSavedAddress?: (id: string) => void;
  onConfirmLocation: (result: DeliveryLocationResult) => void;
  required?: boolean;
}) {
  const [step, setStep] = useState<"search" | "map">("search");
  const [searchText, setSearchText] = useState("");
  const [searching, setSearching] = useState(false);
  const [predictions, setPredictions] = useState<SearchPrediction[]>([]);
  const [locatingGps, setLocatingGps] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [resolvingPin, setResolvingPin] = useState(false);
  const [resolvingPredictionId, setResolvingPredictionId] = useState<string | null>(null);

  const defaultLat = initialLat ?? storeLat ?? 12.9716;
  const defaultLng = initialLng ?? storeLng ?? 77.5946;

  const [pinLat, setPinLat] = useState<number>(defaultLat);
  const [pinLng, setPinLng] = useState<number>(defaultLng);
  const [zoom, setZoom] = useState<number>(17);

  const [draftAddress, setDraftAddress] = useState(initialAddress);
  const [draftLandmark, setDraftLandmark] = useState(initialLandmark);
  const [draftPincode, setDraftPincode] = useState(initialPincode);
  const [draftLabel, setDraftLabel] = useState(initialLabel || "Home");
  const [saveToList, setSaveToList] = useState(true);
  const [gmapsReady, setGmapsReady] = useState(false);

  const gmapContainerRef = useRef<HTMLDivElement>(null);
  const gmapInstanceRef = useRef<{
    setCenter: (pos: { lat: number; lng: number }) => void;
    setZoom: (z: number) => void;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep("search");
    setSearchText("");
    setPredictions([]);
    setGeoError(null);
    setValidationError(null);
    setPinLat(initialLat ?? storeLat ?? 12.9716);
    setPinLng(initialLng ?? storeLng ?? 77.5946);
    setDraftAddress(initialAddress);
    setDraftLandmark(initialLandmark);
    setDraftPincode(initialPincode);
    setDraftLabel(initialLabel || "Home");
  }, [open, initialAddress, initialLandmark, initialPincode, initialLat, initialLng, storeLat, storeLng, initialLabel]);

  const reverseGeocode = useCallback(
    async (lat: number, lng: number) => {
      setResolvingPin(true);
      try {
        const res = await fetch(
          `/api/v1/public/maps/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
          { headers: { Accept: "application/json" } },
        );
        if (res.ok) {
          const json = (await res.json().catch(() => null)) as {
            data?: Record<string, unknown>;
            formatted_address?: string;
            address?: string | Record<string, unknown>;
            display_name?: string;
            pincode?: string;
            postal_code?: string;
            postcode?: string;
            landmark?: string;
            sublocality?: string;
            area?: string;
          } | null;
          const payload = (json?.data && typeof json.data === "object" ? json.data : json) as Record<
            string,
            unknown
          > | null;
          if (payload) {
            const addrObj =
              payload.address && typeof payload.address === "object"
                ? (payload.address as Record<string, unknown>)
                : null;
            const formatted =
              (typeof payload.formatted_address === "string" && payload.formatted_address.trim()) ||
              (typeof payload.address === "string" && payload.address.trim()) ||
              (typeof payload.display_name === "string" && payload.display_name.trim()) ||
              "";
            if (formatted) {
              setDraftAddress(formatted);
            }
            const rawPin =
              (typeof payload.pincode === "string" && payload.pincode) ||
              (typeof payload.postal_code === "string" && payload.postal_code) ||
              (typeof payload.postcode === "string" && payload.postcode) ||
              (typeof addrObj?.postcode === "string" && addrObj.postcode) ||
              "";
            const digits = rawPin.replace(/\D/g, "").slice(0, 6);
            if (digits) setDraftPincode(digits);

            const near =
              (typeof payload.landmark === "string" && payload.landmark.trim()) ||
              (typeof payload.sublocality === "string" && payload.sublocality.trim()) ||
              (typeof payload.area === "string" && payload.area.trim()) ||
              (typeof addrObj?.neighbourhood === "string" && addrObj.neighbourhood.trim()) ||
              (typeof addrObj?.suburb === "string" && addrObj.suburb.trim()) ||
              "";
            if (near) setDraftLandmark((prev) => prev || near);
            if (formatted && payload.provider !== "none") return;
          }
        }

        // Secondary browser Google Maps JS Geocoder fallback when key is loaded
        const gw = window as unknown as GoogleWindow;
        if (googleMapsApiKey && gw.google?.maps?.Geocoder) {
          const geocoder = new gw.google.maps.Geocoder();
          await new Promise<boolean>((resolve) => {
            geocoder.geocode({ location: { lat, lng } }, (results, status) => {
              if (status === "OK" && results && results[0]) {
                const first = results[0];
                if (first.formatted_address) {
                  setDraftAddress(first.formatted_address);
                }
                const pinComp = first.address_components?.find((c) => c.types.includes("postal_code"));
                if (pinComp?.long_name) {
                  setDraftPincode(pinComp.long_name.replace(/\D/g, "").slice(0, 6));
                }
                const subComp = first.address_components?.find(
                  (c) => c.types.includes("sublocality_level_1") || c.types.includes("neighborhood"),
                );
                if (subComp?.long_name && !draftLandmark) {
                  setDraftLandmark(subComp.long_name);
                }
                resolve(true);
              } else {
                resolve(false);
              }
            });
          });
        }
      } catch {
        // Silent reverse-geocode fallback: preserve existing draft values
      } finally {
        setResolvingPin(false);
      }
    },
    [googleMapsApiKey, draftLandmark],
  );

  // Debounced place search via backend Google Maps Proxy (/api/v1/public/maps/autocomplete)
  useEffect(() => {
    if (!open || step !== "search") return;
    const q = searchText.trim();
    if (q.length < 3) {
      setPredictions([]);
      return;
    }

    const controller = new AbortController();
    const handle = window.setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams({ q });
        if (Number.isFinite(defaultLat) && Number.isFinite(defaultLng)) {
          params.set("lat", String(defaultLat));
          params.set("lng", String(defaultLng));
        }
        const res = await fetch(`/api/v1/public/maps/autocomplete?${params.toString()}`, {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (!res.ok) {
          setPredictions([]);
          return;
        }
        const json = (await res.json().catch(() => null)) as {
          data?: { predictions?: unknown[] } | unknown[];
          predictions?: unknown[];
        } | null;
        const rawList: unknown[] = Array.isArray(json?.data)
          ? json.data
          : Array.isArray((json?.data as { predictions?: unknown[] } | undefined)?.predictions)
            ? ((json?.data as { predictions?: unknown[] }).predictions ?? [])
            : Array.isArray(json?.predictions)
              ? json.predictions
              : [];

        const mapped: SearchPrediction[] = [];
        rawList.forEach((entry, idx) => {
          if (!entry || typeof entry !== "object") return;
          const r = entry as Record<string, unknown>;
          const structured =
            r.structured_formatting && typeof r.structured_formatting === "object"
              ? (r.structured_formatting as Record<string, unknown>)
              : null;
          const addrObj =
            r.address && typeof r.address === "object" ? (r.address as Record<string, unknown>) : null;
          const fullAddress = String(
            r.description || r.formatted_address || r.full_address || r.display_name || r.label || "",
          ).trim();
          const parts = fullAddress
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean);
          const primary = String(
            r.primary_text ||
              r.main_text ||
              structured?.main_text ||
              r.primary ||
              r.name ||
              parts[0] ||
              fullAddress,
          ).trim();
          const secondary = String(
            r.secondary_text ||
              structured?.secondary_text ||
              r.secondary ||
              parts.slice(1, 4).join(", "),
          ).trim();
          if (!primary && !fullAddress) return;

          const placeId = typeof r.place_id === "string" && r.place_id.trim() ? r.place_id.trim() : undefined;
          const rawLat = r.lat ?? r.latitude;
          const rawLng = r.lng ?? r.lon ?? r.longitude;
          const latNum = rawLat !== null && rawLat !== undefined && rawLat !== "" ? Number(rawLat) : NaN;
          const lngNum = rawLng !== null && rawLng !== undefined && rawLng !== "" ? Number(rawLng) : NaN;
          const rawPin = String(
            r.pincode || r.postal_code || r.postcode || addrObj?.postcode || "",
          );

          mapped.push({
            id: placeId || String(r.id ?? `${idx}-${primary}`),
            placeId,
            primary: primary || fullAddress,
            secondary,
            fullAddress: fullAddress || [primary, secondary].filter(Boolean).join(", "),
            pincode: rawPin.replace(/\D/g, "").slice(0, 6),
            landmark:
              (typeof r.landmark === "string" && r.landmark.trim()) ||
              (typeof r.sublocality === "string" && r.sublocality.trim()) ||
              undefined,
            lat: Number.isFinite(latNum) ? latNum : null,
            lng: Number.isFinite(lngNum) ? lngNum : null,
          });
        });

        setPredictions(mapped);
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          setPredictions([]);
        }
      } finally {
        setSearching(false);
      }
    }, 320);

    return () => {
      controller.abort();
      window.clearTimeout(handle);
    };
  }, [searchText, open, step, defaultLat, defaultLng]);

  const handleSelectPrediction = async (pred: SearchPrediction) => {
    let nextLat = pred.lat;
    let nextLng = pred.lng;
    let nextAddress = pred.fullAddress;
    let nextPincode = pred.pincode;
    let nextLandmark = pred.landmark || "";

    if (pred.placeId && (nextLat === null || nextLng === null || !nextPincode)) {
      setResolvingPredictionId(pred.id);
      try {
        const res = await fetch(
          `/api/v1/public/maps/place-details?place_id=${encodeURIComponent(pred.placeId)}`,
          { headers: { Accept: "application/json" } },
        );
        if (res.ok) {
          const json = (await res.json().catch(() => null)) as {
            data?: Record<string, unknown>;
          } & Record<string, unknown> | null;
          const payload = (json?.data && typeof json.data === "object" ? json.data : json) as Record<
            string,
            unknown
          > | null;
          if (payload) {
            const pLat = Number(payload.lat ?? payload.latitude);
            const pLng = Number(payload.lng ?? payload.lon ?? payload.longitude);
            if (Number.isFinite(pLat) && Number.isFinite(pLng)) {
              nextLat = pLat;
              nextLng = pLng;
            }
            const pAddr =
              (typeof payload.formatted_address === "string" && payload.formatted_address.trim()) ||
              (typeof payload.address === "string" && payload.address.trim()) ||
              (typeof payload.display_name === "string" && payload.display_name.trim()) ||
              "";
            if (pAddr) nextAddress = pAddr;
            const pPin = String(payload.pincode || payload.postal_code || payload.postcode || "")
              .replace(/\D/g, "")
              .slice(0, 6);
            if (pPin) nextPincode = pPin;
            const pNear =
              (typeof payload.landmark === "string" && payload.landmark.trim()) ||
              (typeof payload.sublocality === "string" && payload.sublocality.trim()) ||
              (typeof payload.area === "string" && payload.area.trim()) ||
              "";
            if (pNear) nextLandmark = pNear;
          }
        }
      } catch {
        // Proceed cleanly with prediction metadata
      } finally {
        setResolvingPredictionId(null);
      }
    }

    if (nextLat !== null && nextLng !== null) {
      setPinLat(nextLat);
      setPinLng(nextLng);
      gmapInstanceRef.current?.setCenter({ lat: nextLat, lng: nextLng });
    }
    if (nextAddress) setDraftAddress(nextAddress);
    if (nextPincode) setDraftPincode(nextPincode);
    if (nextLandmark) setDraftLandmark((prev) => prev || nextLandmark);
    setStep("map");
  };

  // Mount Google Maps when key is configured and step === "map"
  useEffect(() => {
    if (!open || step !== "map" || !googleMapsApiKey) {
      setGmapsReady(false);
      return;
    }
    let cancelled = false;
    let idleListener: { remove: () => void } | null = null;

    void ensureGoogleMapsLoaded(googleMapsApiKey)
      .then(() => {
        if (cancelled || !gmapContainerRef.current) return;
        const gw = window as unknown as GoogleWindow;
        if (!gw.google?.maps) return;
        const map = new gw.google.maps.Map(gmapContainerRef.current, {
          center: { lat: pinLat, lng: pinLng },
          zoom,
          disableDefaultUI: true,
          zoomControl: true,
          gestureHandling: "greedy",
        });
        gmapInstanceRef.current = map;
        setGmapsReady(true);
        idleListener = map.addListener("idle", () => {
          const c = map.getCenter();
          if (!c) return;
          const nextLat = c.lat();
          const nextLng = c.lng();
          if (Math.abs(nextLat - pinLat) > 0.0001 || Math.abs(nextLng - pinLng) > 0.0001) {
            setPinLat(nextLat);
            setPinLng(nextLng);
            void reverseGeocode(nextLat, nextLng);
          }
        });
      })
      .catch(() => {
        if (!cancelled) setGmapsReady(false);
      });

    return () => {
      cancelled = true;
      idleListener?.remove();
    };
  }, [open, step, googleMapsApiKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleUseCurrentLocation = () => {
    setGeoError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError("Location services are unavailable in this browser.");
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const nextLat = pos.coords.latitude;
        const nextLng = pos.coords.longitude;
        setPinLat(nextLat);
        setPinLng(nextLng);
        gmapInstanceRef.current?.setCenter({ lat: nextLat, lng: nextLng });
        setStep("map");
        await reverseGeocode(nextLat, nextLng);
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        setGeoError("Could not detect GPS location. Search your area or move the map pin manually.");
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  if (!open) return null;

  const softTint = `color-mix(in srgb, ${brandPrimaryColor} 14%, var(--sf-tint-base, #ffffff))`;
  const headlineLine =
    draftAddress.split(",")[0]?.trim() ||
    (resolvingPin ? "Pinning exact location..." : "Pinned location");
  const secondaryLine =
    draftAddress.split(",").slice(1).join(",").trim() ||
    `${pinLat.toFixed(5)}, ${pinLng.toFixed(5)}`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 sm:items-center sm:p-4">
      <div className="flex h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-auto sm:max-h-[88vh] sm:max-w-lg sm:rounded-3xl">
        {/* Top Modal Header */}
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5">
          {step === "map" ? (
            <button
              type="button"
              onClick={() => setStep("search")}
              aria-label="Back to search"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft size={19} />
            </button>
          ) : !required ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-slate-700 hover:bg-slate-100"
            >
              <X size={19} />
            </button>
          ) : (
            <span
              style={{ backgroundColor: softTint, color: brandPrimaryColor }}
              className="inline-flex size-8 items-center justify-center rounded-full"
            >
              <MapPin size={17} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold tracking-tight text-slate-900">
              {step === "search" ? "Select delivery location" : "Confirm delivery location"}
            </h3>
            {required ? (
              <p className="text-[11.5px] font-medium text-slate-500">
                Required to verify delivery availability for your area
              </p>
            ) : null}
          </div>
        </div>

        {validationError ? (
          <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-rose-700">
            <span className="mt-0.5 inline-block size-2 shrink-0 rounded-full bg-rose-500" />
            <div>
              <div>Cannot confirm location</div>
              <div className="text-[11.5px] font-normal text-rose-600">{validationError}</div>
            </div>
          </div>
        ) : null}

        {/* STEP 1: SEARCH & SAVED ADDRESSES (Image 6) */}
        {step === "search" && (
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
            {/* Search Box */}
            <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-3 shadow-2xs focus-within:border-slate-400">
              <Search size={18} className="shrink-0 text-slate-400" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search for area, street name or building..."
                autoFocus
                className="w-full bg-transparent text-[14px] text-slate-900 placeholder:text-slate-400 outline-none"
              />
              {searching && <Loader2 size={16} className="animate-spin text-slate-400" />}
              {searchText && !searching && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText("");
                    setPredictions([]);
                  }}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            {/* Use my current location GPS Row */}
            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={locatingGps}
              className="flex w-full cursor-pointer items-center justify-between rounded-2xl px-1 py-2 text-left transition hover:bg-slate-50"
            >
              <div className="flex items-center gap-3.5">
                <div
                  style={{ backgroundColor: softTint, color: brandPrimaryColor }}
                  className="flex size-10 shrink-0 items-center justify-center rounded-full"
                >
                  {locatingGps ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Crosshair size={18} />
                  )}
                </div>
                <div>
                  <p style={{ color: brandPrimaryColor }} className="text-[14px] font-semibold">
                    {locatingGps ? "Detecting GPS location..." : "Use my current location"}
                  </p>
                  <p className="text-[13.5px] text-slate-500">Find me using GPS</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => setStep("map")}
              style={{ color: brandPrimaryColor }}
              className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-[13.5px] font-semibold hover:underline"
            >
              <MapPin size={14} />
              <span>Drop pin on map manually</span>
            </button>

            {geoError && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13.5px] text-amber-800">
                {geoError}
              </div>
            )}

            {/* Live Search Predictions */}
            {predictions.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-100 pt-4">
                <p className="px-1 text-[13.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Search Results
                </p>
                <div className="divide-y divide-slate-100">
                  {predictions.map((pred) => {
                    const isResolving = resolvingPredictionId === pred.id;
                    return (
                      <button
                        key={pred.id}
                        type="button"
                        disabled={Boolean(resolvingPredictionId)}
                        onClick={() => void handleSelectPrediction(pred)}
                        className="flex w-full cursor-pointer items-start gap-3 py-3 text-left transition hover:bg-slate-50 rounded-xl px-1 disabled:opacity-60"
                      >
                        <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                          {isResolving ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <MapPin size={15} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13.5px] font-semibold text-slate-900">
                            {pred.primary}
                          </p>
                          <p className="line-clamp-2 text-[13.5px] text-slate-500">
                            {pred.secondary || pred.fullAddress}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SAVED ADDRESSES (Image 6) */}
            {savedAddresses.length > 0 && (
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <p className="px-1 text-[13.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Saved Addresses
                </p>
                <div className="space-y-2.5">
                  {savedAddresses.map((addr) => {
                    const isSelected = selectedAddressId === addr.id;
                    const Icon = addr.label === "Work" ? Briefcase : addr.label === "Home" ? Home : MapPin;
                    return (
                      <div
                        key={addr.id}
                        onClick={() => {
                          onSelectSavedAddress(addr);
                          onClose();
                        }}
                        className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition ${
                          isSelected
                            ? "border-slate-300 bg-slate-50/70"
                            : "border-transparent hover:border-slate-200 hover:bg-slate-50/50"
                        }`}
                      >
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                          <Icon size={16} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="text-[14px] font-semibold text-slate-900">
                              {addr.label || "Saved"}
                            </p>
                            {isSelected && (
                              <span
                                style={{ backgroundColor: softTint, color: brandPrimaryColor }}
                                className="rounded-full px-2 py-0.5 text-[14px] font-semibold"
                              >
                                Selected
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[13.5px] leading-relaxed text-slate-500">
                            {addr.address}
                            {addr.landmark ? `, Near ${addr.landmark}` : ""}
                            {addr.pincode ? ` - ${addr.pincode}` : ""}
                          </p>
                        </div>
                        {onDeleteSavedAddress && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteSavedAddress(addr.id);
                            }}
                            aria-label="Delete saved address"
                            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 2: INTERACTIVE MAP & CONFIRM PIN (Image 7) */}
        {step === "map" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Map Canvas */}
            <div className="relative h-[280px] sm:h-[310px] w-full shrink-0 overflow-hidden bg-slate-100">
              {googleMapsApiKey ? (
                <>
                  <div ref={gmapContainerRef} className="h-full w-full" />
                  {!gmapsReady && (
                    <InteractiveOsmPinMap
                      lat={pinLat}
                      lng={pinLng}
                      zoom={zoom}
                      onCommitCenter={(lat, lng) => {
                        setPinLat(lat);
                        setPinLng(lng);
                        void reverseGeocode(lat, lng);
                      }}
                      onZoomChange={setZoom}
                    />
                  )}
                </>
              ) : (
                <InteractiveOsmPinMap
                  lat={pinLat}
                  lng={pinLng}
                  zoom={zoom}
                  onCommitCenter={(lat, lng) => {
                    setPinLat(lat);
                    setPinLng(lng);
                    void reverseGeocode(lat, lng);
                  }}
                  onZoomChange={setZoom}
                />
              )}

              {/* Centered Pin + Dark Tooltip (Image 7) */}
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center pb-8">
                <div className="mb-2 rounded-xl bg-slate-900 px-3.5 py-2 text-center shadow-lg">
                  <p className="text-[13.5px] font-semibold text-white leading-tight">
                    Your order will be delivered here
                  </p>
                  <p className="text-[13.5px] text-slate-300 mt-0.5">
                    Move the map to place the pin at your exact location
                  </p>
                </div>
                <div className="relative flex flex-col items-center">
                  <div
                    style={{ backgroundColor: brandPrimaryColor }}
                    className="flex size-9 items-center justify-center rounded-full text-white shadow-lg ring-4 ring-white"
                  >
                    <MapPin size={18} />
                  </div>
                  <div className="h-2 w-2 rounded-full bg-slate-900/30 blur-[1px] mt-0.5" />
                </div>
              </div>

              {/* Floating Use my location pill (bottom-left of map) */}
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locatingGps}
                className="absolute bottom-3 left-3 z-20 inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-[13.5px] font-semibold text-slate-800 shadow-md transition hover:bg-slate-50"
              >
                {locatingGps ? (
                  <Loader2 size={14} style={{ color: brandPrimaryColor }} className="animate-spin" />
                ) : (
                  <Crosshair size={14} style={{ color: brandPrimaryColor }} />
                )}
                <span>Use my location</span>
              </button>
            </div>

            {/* Bottom Pin Details + Editable Address Fields */}
            <div className="flex-1 overflow-y-auto border-t border-slate-100 bg-white px-4 py-4 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <MapPin size={18} style={{ color: brandPrimaryColor }} className="mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold text-slate-900">
                      {headlineLine}
                    </p>
                    <p className="line-clamp-2 text-[13.5px] text-slate-500">{secondaryLine}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStep("search")}
                  style={{ color: brandPrimaryColor, borderColor: `${brandPrimaryColor}35` }}
                  className="shrink-0 cursor-pointer rounded-lg border px-2.5 py-1 text-[13.5px] font-semibold uppercase tracking-wide hover:bg-slate-50"
                >
                  CHANGE
                </button>
              </div>

              {/* Street / Flat refinement + PIN + Label */}
              <div className="space-y-2.5 pt-1">
                <input
                  type="text"
                  value={draftAddress}
                  onChange={(e) => setDraftAddress(e.target.value)}
                  placeholder="House / Flat / Block no. & full street address *"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400 focus:bg-white"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={draftLandmark}
                    onChange={(e) => setDraftLandmark(e.target.value)}
                    placeholder="Landmark (optional)"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400 focus:bg-white"
                  />
                  <input
                    type="text"
                    value={draftPincode}
                    onChange={(e) => setDraftPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="6-digit PIN code"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400 focus:bg-white"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    {(["Home", "Work", "Other"] as const).map((lbl) => {
                      const active = draftLabel === lbl;
                      return (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => setDraftLabel(lbl)}
                          style={
                            active
                              ? {
                                  borderColor: brandPrimaryColor,
                                  backgroundColor: softTint,
                                  color: brandPrimaryColor,
                                }
                              : undefined
                          }
                          className={`cursor-pointer rounded-lg border px-3 py-1 text-[14px] font-semibold transition ${
                            active
                              ? ""
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[14px] font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={saveToList}
                      onChange={(e) => setSaveToList(e.target.checked)}
                      style={{ accentColor: brandPrimaryColor }}
                      className="rounded border-slate-300"
                    />
                    Save address
                  </label>
                </div>
              </div>

              <button
                type="button"
                disabled={!draftAddress.trim()}
                onClick={() => {
                  setValidationError(null);
                  onConfirmLocation({
                    address: draftAddress.trim(),
                    landmark: draftLandmark.trim(),
                    pincode: draftPincode.trim(),
                    latitude: pinLat,
                    longitude: pinLng,
                    liveLocationUrl: `https://www.google.com/maps?q=${pinLat},${pinLng}`,
                    label: draftLabel || "Home",
                    saveToList,
                  });
                  onClose();
                }}
                style={{ backgroundColor: brandPrimaryColor }}
                className="w-full cursor-pointer rounded-2xl py-3.5 text-[14px] font-semibold text-white shadow-md transition hover:opacity-95 disabled:opacity-45"
              >
                Confirm location
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";

const CITY_PRESETS = [
  { label: "Bengaluru", lat: 12.9716, lng: 77.5946 },
  { label: "Hyderabad", lat: 17.385, lng: 78.4867 },
  { label: "Mumbai", lat: 19.076, lng: 72.8777 },
  { label: "Delhi", lat: 28.6139, lng: 77.209 },
  { label: "Chennai", lat: 13.0827, lng: 80.2707 },
];

export function PinMap({
  lat,
  lng,
  className = "h-36 w-full",
  editable = false,
  onChange,
}: {
  lat: number;
  lng: number;
  className?: string;
  editable?: boolean;
  onChange?: (coords: { lat: number; lng: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const safeLat = Number.isFinite(lat) ? lat : 12.9716;
  const safeLng = Number.isFinite(lng) ? lng : 77.5946;

  useEffect(() => {
    let stop = false;
    void fetch("/api/v1/public/maps", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { api_key?: string | null } } | null) => {
        if (!stop && body?.data?.api_key) setKey(body.data.api_key);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (!key) return;
    const win = window as Window & { google?: { maps?: unknown } };
    if (win.google?.maps) {
      setReady(true);
      return;
    }
    const id = "console-pin-map";
    let script = document.getElementById(id) as HTMLScriptElement | null;
    const mark = () => setReady(true);
    if (!script) {
      script = document.createElement("script");
      script.id = id;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}`;
      script.async = true;
      script.onload = mark;
      document.head.appendChild(script);
    } else if (win.google?.maps) {
      mark();
    } else {
      script.addEventListener("load", mark);
    }
  }, [key]);

  useEffect(() => {
    if (!ready || !box.current) return;
    const google = (
      window as Window & {
        google?: {
          maps: {
            Map: new (...args: unknown[]) => {
              setCenter: (p: unknown) => void;
              addListener: (evt: string, fn: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => void;
            };
            Marker: new (opts: unknown) => {
              setPosition: (p: unknown) => void;
              addListener: (evt: string, fn: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => void;
            };
          };
        };
      }
    ).google;
    if (!google?.maps) return;
    const map = new google.maps.Map(box.current, {
      center: { lat: safeLat, lng: safeLng },
      zoom: 15,
      disableDefaultUI: !editable,
      gestureHandling: "cooperative",
      clickableIcons: false,
    });
    const marker = new google.maps.Marker({
      position: { lat: safeLat, lng: safeLng },
      map,
      draggable: editable,
    });

    if (editable && onChange) {
      map.addListener("click", (e) => {
        if (!e.latLng) return;
        const nextLat = Number(e.latLng.lat().toFixed(6));
        const nextLng = Number(e.latLng.lng().toFixed(6));
        marker.setPosition({ lat: nextLat, lng: nextLng });
        onChange({ lat: nextLat, lng: nextLng });
      });
      marker.addListener("dragend", (e) => {
        if (!e.latLng) return;
        const nextLat = Number(e.latLng.lat().toFixed(6));
        const nextLng = Number(e.latLng.lng().toFixed(6));
        onChange({ lat: nextLat, lng: nextLng });
      });
    }
  }, [ready, safeLat, safeLng, editable, onChange]);

  const mapNode = !ready ? (
    <div
      className={`${className} flex flex-col items-center justify-center bg-surface-muted/60 px-4 text-center text-muted`}
    >
      <p className="text-[12.5px] font-semibold text-ink">
        {key ? "Loading Google Maps..." : "Map unavailable"}
      </p>
      <p className="mt-0.5 text-[11px] text-muted">
        {key
          ? `${safeLat.toFixed(5)}, ${safeLng.toFixed(5)}`
          : "Configure Google Maps API key in Super Admin to view interactive maps."}
      </p>
    </div>
  ) : (
    <div ref={box} className={className} />
  );

  if (!editable) {
    return mapNode;
  }

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-xl border border-line bg-surface-muted/40">{mapNode}</div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {CITY_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChange?.({ lat: preset.lat, lng: preset.lng })}
              className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            if (typeof navigator !== "undefined" && navigator.geolocation) {
              navigator.geolocation.getCurrentPosition((pos) => {
                onChange?.({
                  lat: Number(pos.coords.latitude.toFixed(6)),
                  lng: Number(pos.coords.longitude.toFixed(6)),
                });
              });
            }
          }}
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
        >
          Use my current GPS
        </button>
      </div>
    </div>
  );
}

export function readPin(latitude?: number | null, longitude?: number | null, url?: string | null) {
  if (typeof latitude === "number" && typeof longitude === "number" && Number.isFinite(latitude) && Number.isFinite(longitude)) {
    return { lat: latitude, lng: longitude };
  }
  const match = url?.match(/q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  return { lat: Number(match[1]), lng: Number(match[2]) };
}

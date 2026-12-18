"use client";

import { Camera, ScanBarcode, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function BarcodeQrScannerModal({
  open,
  title = "Scan",
  placeholder = "Scan with USB barcode/QR scanner or type code & press Enter...",
  onDetected,
  onClose,
}: {
  open: boolean;
  title?: string;
  placeholder?: string;
  onDetected: (code: string) => void;
  onClose: () => void;
}) {
  const [cameraActive, setCameraActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      setError(null);
      setManualCode("");
    }
    return () => stopCamera();
  }, [open]);

  if (!open) return null;

  async function startCamera() {
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Camera API is not available in this browser. Use a USB scanner, image upload, or manual code entry.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
        const Detector = (window as any).BarcodeDetector;
        if (!Detector) {
          setError("Live camera started. Native barcode auto-detection is not supported on this browser — type or scan with USB reader below.");
          return;
        }
        const detector = new Detector({
          formats: ["qr_code", "ean_13", "ean_8", "code_128", "code_39", "upc_a", "upc_e"],
        });
        const tick = async () => {
          if (!videoRef.current || !streamRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes?.length > 0 && codes[0].rawValue) {
              const found = String(codes[0].rawValue).trim();
              stopCamera();
              onDetected(found);
              return;
            }
          } catch {
            // ignore transient frame errors
          }
          rafRef.current = requestAnimationFrame(() => void tick());
        };
        rafRef.current = requestAnimationFrame(() => void tick());
      }, 100);
    } catch (e: any) {
      setError(e?.message || "Camera permission was denied.");
    }
  }

  async function handleImageFile(file: File) {
    setError(null);
    const Detector = (window as any).BarcodeDetector;
    if (!Detector) {
      setError("Image barcode decoding requires a Chromium browser with BarcodeDetector support. Please enter the code below.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new Detector({
        formats: ["qr_code", "ean_13", "ean_8", "code_128", "code_39", "upc_a", "upc_e"],
      });
      const codes = await detector.detect(bitmap);
      if (codes?.length > 0 && codes[0].rawValue) {
        onDetected(String(codes[0].rawValue).trim());
      } else {
        setError("No barcode or QR code was detected in that image.");
      }
    } catch {
      setError("Could not decode barcode/QR from that image.");
    }
  }

  function submitManual(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    stopCamera();
    onDetected(cleaned);
    setManualCode("");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">{title}</h3>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/70 p-6 text-center">
          {cameraActive ? (
            <div className="w-full space-y-2">
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-52 w-full rounded-lg bg-black object-cover"
              />
              <button
                type="button"
                onClick={stopCamera}
                className="text-xs font-semibold text-rose-600 hover:underline"
              >
                Stop Camera
              </button>
            </div>
          ) : (
            <>
              <div className="grid size-14 place-items-center rounded-2xl bg-white text-slate-700 shadow-2xs border border-slate-200">
                <ScanBarcode size={28} />
              </div>
              <button
                type="button"
                onClick={() => void startCamera()}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-2xs hover:bg-slate-50"
              >
                <Camera size={14} />
                Request Camera Permissions
              </button>
              <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 underline hover:text-accent">
                <Upload size={13} />
                Scan an Image File
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImageFile(f);
                  }}
                />
              </label>
            </>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {error}
          </div>
        )}

        <form onSubmit={submitManual} className="mt-4 flex items-center gap-2">
          <input
            type="text"
            autoFocus
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={placeholder}
            className="h-10 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={!manualCode.trim()}
            className="h-10 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
          >
            Add
          </button>
        </form>
      </div>
    </div>
  );
}

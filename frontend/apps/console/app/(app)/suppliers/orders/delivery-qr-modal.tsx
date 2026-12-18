"use client";

import { Check, Copy, Download, QrCode, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

export function DeliveryQrModal({
  poNumber,
  token,
  onClose,
}: {
  poNumber: string;
  token: string | null;
  onClose: () => void;
}) {
  const [dataUrl, setDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    void QRCode.toDataURL(token, { width: 260, margin: 2 }).then(setDataUrl).catch(() => {});
  }, [token]);

  if (!token) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl border border-line bg-white p-6 text-center shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-left">
            <span className="grid size-9 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
              <QrCode size={18} />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Delivery GRN QR Code</h3>
              <p className="text-[11.5px] text-slate-500">Order {poNumber}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close delivery QR dialog"
            title="Close delivery QR dialog"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
          >
            <X size={16} />
          </button>
        </div>

        <p className="mt-3 text-xs text-slate-600">
          Show this QR code to the retailer upon arrival. Scanning it opens the Goods Received Note (GRN) immediately for stock verification and printing.
        </p>

        <div className="mt-4 flex justify-center rounded-2xl border border-slate-200 bg-slate-50 p-4">
          {dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={dataUrl} alt={`Delivery QR for ${poNumber}`} className="h-56 w-56 rounded-lg" />
          ) : (
            <div className="grid h-56 w-56 place-items-center text-xs text-slate-400">Generating QR...</div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800">
          <span className="truncate">{token}</span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(token);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            }}
            className="ml-2 inline-flex items-center gap-1 text-[11px] font-semibold text-accent"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        <div className="mt-4 flex gap-2">
          {dataUrl && (
            <a
              href={dataUrl}
              download={`${poNumber}-delivery-qr.png`}
              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download size={14} /> Save QR
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 flex-1 rounded-xl bg-accent text-xs font-semibold text-accent-ink hover:bg-accent-hover"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

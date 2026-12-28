"use client";

import { formatDateTimeIST } from "@selfx/types";
import { notify } from "@selfx/ui";
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  UserCheck,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { hrmCsrf } from "./HrmWorkspace";

export type StaffQrStoreOption = {
  id: string;
  name: string;
  code?: string;
};

type StaffQrData = {
  staff_qr_token: string;
  staff_qr_enabled: boolean;
  staff_qr_rotated_at: string | null;
  store_name?: string;
  store_code?: string;
};

export function StaffQrPosterView({
  storeId,
  storeName,
  storeCode,
  stores,
  canManage = true,
  onChangeStore,
  active = true,
  inModal = false,
}: {
  storeId: string;
  storeName: string;
  storeCode?: string;
  stores?: StaffQrStoreOption[];
  canManage?: boolean;
  onChangeStore?: (nextStoreId: string) => void;
  active?: boolean;
  inModal?: boolean;
}) {
  const [qrInfo, setQrInfo] = useState<StaffQrData | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchStaffQr = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/staff-qr`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(body?.error?.message || body?.message || "Could not load Store Staff QR.");
        setQrInfo(null);
        return;
      }
      const d = body?.data ?? body;
      if (d?.staff_qr_token) {
        setQrInfo({
          staff_qr_token: String(d.staff_qr_token),
          staff_qr_enabled: d.staff_qr_enabled !== false,
          staff_qr_rotated_at: d.staff_qr_rotated_at ?? null,
          store_name: d.store_name ?? storeName,
          store_code: d.store_code ?? storeCode,
        });
      } else {
        setErrorMsg("Store Staff QR token is not available for this branch.");
      }
    } catch {
      setErrorMsg("Network error while loading Store Staff QR.");
    } finally {
      setLoading(false);
    }
  }, [storeId, storeName, storeCode]);

  useEffect(() => {
    if (active && storeId) {
      setConfirmRotate(false);
      void fetchStaffQr();
    }
  }, [active, storeId, fetchStaffQr]);

  const checkinUrl =
    qrInfo?.staff_qr_token && typeof window !== "undefined"
      ? `${window.location.origin}/staff-checkin/${encodeURIComponent(qrInfo.staff_qr_token)}`
      : "";

  useEffect(() => {
    if (!checkinUrl) {
      setQrDataUrl("");
      return;
    }
    void QRCode.toDataURL(checkinUrl, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: "H",
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [checkinUrl]);

  async function handleToggleEnabled() {
    if (!qrInfo || !storeId) return;
    const nextEnabled = !qrInfo.staff_qr_enabled;
    setToggling(true);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/staff-qr`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify({ staff_qr_enabled: nextEnabled }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not update Store Staff QR status.");
        return;
      }
      const d = body?.data ?? body;
      setQrInfo((prev) =>
        prev
          ? {
              ...prev,
              staff_qr_enabled: typeof d?.staff_qr_enabled === "boolean" ? d.staff_qr_enabled : nextEnabled,
              staff_qr_token: d?.staff_qr_token ?? prev.staff_qr_token,
              staff_qr_rotated_at: d?.staff_qr_rotated_at ?? prev.staff_qr_rotated_at,
            }
          : prev,
      );
      notify.success(
        nextEnabled
          ? `Store Staff QR enabled for ${storeName}.`
          : `Store Staff QR paused for ${storeName}.`,
      );
    } catch {
      notify.error("Network error updating Store Staff QR.");
    } finally {
      setToggling(false);
    }
  }

  async function handleRotateQr() {
    if (!storeId) return;
    setRotating(true);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/staff-qr/rotate`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not rotate Store Staff QR.");
        return;
      }
      const d = body?.data ?? body;
      setQrInfo({
        staff_qr_token: String(d.staff_qr_token),
        staff_qr_enabled: d.staff_qr_enabled !== false,
        staff_qr_rotated_at: d.staff_qr_rotated_at ?? new Date().toISOString(),
        store_name: d.store_name ?? storeName,
        store_code: d.store_code ?? storeCode,
      });
      setConfirmRotate(false);
      notify.success("Store Staff QR regenerated! Previous printed posters are now invalid.");
    } catch {
      notify.error("Network error rotating Store Staff QR.");
    } finally {
      setRotating(false);
    }
  }

  function handleCopyLink() {
    if (!checkinUrl) return;
    void navigator.clipboard.writeText(checkinUrl);
    setCopied(true);
    notify.success("Staff Check-In QR link copied.");
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleDownloadPng() {
    if (!qrDataUrl) return;
    const displayBranch = qrInfo?.store_name || storeName || "Store Branch";
    try {
      const canvas = document.createElement("canvas");
      const w = 1080;
      const h = 1440;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("No canvas context");

      // Background
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);

      // Top violet accent band
      ctx.fillStyle = "#6d28d9";
      ctx.fillRect(0, 0, w, 240);

      // Badge text
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.font = "700 24px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("STORE STAFF CHECK-IN & SELF-SERVICE", w / 2, 82);

      // Store Name
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 48px sans-serif";
      ctx.fillText(displayBranch.slice(0, 34), w / 2, 154);

      if (storeCode) {
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.font = "600 22px monospace";
        ctx.fillText(`BRANCH CODE: ${storeCode}`, w / 2, 200);
      }

      // QR Frame
      const qrSize = 580;
      const qrX = (w - qrSize) / 2;
      const qrY = 310;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 8;
      ctx.strokeRect(qrX - 24, qrY - 24, qrSize + 48, qrSize + 48);

      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("QR image load failed"));
        img.src = qrDataUrl;
      });
      ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

      // 3-step visual instructions
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 32px sans-serif";
      ctx.fillText("How to Check In", w / 2, 1005);

      const steps = [
        "1. Scan this Store QR with your phone camera",
        "2. Sign in with your Staff Email + Password or Mobile + OTP",
        "3. Mark Attendance, Request Leave & View Details / Payslips",
      ];
      ctx.fillStyle = "#475569";
      ctx.font = "500 26px sans-serif";
      steps.forEach((line, idx) => {
        ctx.fillText(line, w / 2, 1072 + idx * 58);
      });

      // Security footer
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(90, 1275, w - 180, 88);
      ctx.fillStyle = "#334155";
      ctx.font = "600 22px sans-serif";
      ctx.fillText("For authorized store staff only · Display inside staff counter area", w / 2, 1327);

      const posterUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = posterUrl;
      a.download = `staff-checkin-qr-${(storeCode || displayBranch).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
      a.click();
      notify.success("Store Staff QR poster PNG downloaded.");
    } catch {
      const a = document.createElement("a");
      a.href = qrDataUrl;
      a.download = `staff-checkin-qr-${(storeCode || "store").toLowerCase()}.png`;
      a.click();
    }
  }

  function handlePrintPoster() {
    if (!qrDataUrl) return;
    const displayBranch = qrInfo?.store_name || storeName || "Store Branch";
    const safeBranch = displayBranch.replace(/[<>&"]/g, (c) =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] || c),
    );
    const safeCode = (storeCode || "").replace(/[<>&"]/g, "");
    const popup = window.open("", "_blank", "width=820,height=980");
    if (!popup) {
      notify.error("Pop-up blocked. Please allow pop-ups to print the QR poster.");
      return;
    }
    popup.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Store Staff Check-In QR — ${safeBranch}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #f8fafc;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      justify-content: center;
    }
    .poster {
      width: 100%;
      max-width: 640px;
      background: #ffffff;
      border: 2px solid #0f172a;
      border-radius: 28px;
      overflow: hidden;
      text-align: center;
    }
    .header {
      background: linear-gradient(135deg, #5b3cf5, #6d28d9);
      color: #ffffff;
      padding: 36px 28px 32px;
    }
    .eyebrow {
      display: inline-block;
      padding: 6px 14px;
      border-radius: 999px;
      background: rgba(255,255,255,0.16);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
    }
    .title {
      margin: 14px 0 4px;
      font-size: 32px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
      opacity: 0.85;
    }
    .body { padding: 36px 32px; }
    .qr-box {
      display: inline-block;
      padding: 18px;
      border: 3px solid #0f172a;
      border-radius: 24px;
      background: #ffffff;
    }
    .qr-box img { display: block; width: 300px; height: 300px; }
    .steps {
      margin-top: 28px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 14px;
      text-align: left;
    }
    .step {
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 14px;
      background: #f8fafc;
    }
    .step-num {
      display: inline-flex;
      width: 24px;
      height: 24px;
      border-radius: 999px;
      background: #6d28d9;
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      align-items: center;
      justify-content: center;
      margin-bottom: 8px;
    }
    .step-title { font-size: 13px; font-weight: 700; color: #0f172a; margin-bottom: 4px; }
    .step-desc { font-size: 11.5px; color: #475569; line-height: 1.4; }
    .footer {
      border-top: 1px solid #e2e8f0;
      background: #f8fafc;
      padding: 16px 24px;
      font-size: 12px;
      color: #64748b;
      font-weight: 600;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .poster { max-width: 100%; border-width: 2px; }
    }
  </style>
</head>
<body>
  <div class="poster">
    <div class="header">
      <div class="eyebrow">Store Staff Check-In &amp; Self-Service</div>
      <div class="title">${safeBranch}</div>
      ${safeCode ? `<div class="code">Branch Code: ${safeCode}</div>` : ""}
    </div>
    <div class="body">
      <div class="qr-box">
        <img src="${qrDataUrl}" alt="Store Staff Check-In QR" />
      </div>
      <div class="steps">
        <div class="step">
          <div class="step-num">1</div>
          <div class="step-title">Scan Store QR</div>
          <div class="step-desc">Point your phone camera at this store poster to open check-in.</div>
        </div>
        <div class="step">
          <div class="step-num">2</div>
          <div class="step-title">Sign In</div>
          <div class="step-desc">Authenticate with your Staff Email &amp; Password or Mobile + OTP.</div>
        </div>
        <div class="step">
          <div class="step-num">3</div>
          <div class="step-title">Clock In &amp; Manage</div>
          <div class="step-desc">Mark Attendance, Request Leave, and View Details &amp; Payslips.</div>
        </div>
      </div>
    </div>
    <div class="footer">
      Authorized Store Staff Only &bull; Place inside staff entry or counter area
    </div>
  </div>
  <script>window.onload = function() { setTimeout(function() { window.print(); }, 250); };</script>
</body>
</html>`);
    popup.document.close();
  }

  if (!active) return null;

  const displayBranch = qrInfo?.store_name || storeName || "Store Branch";

  const content = loading ? (
    <div className="flex min-h-[320px] flex-col items-center justify-center gap-2.5 text-sm text-muted">
      <RefreshCw size={20} className="animate-spin text-accent" />
      <span>Loading Store Staff QR for {storeName}...</span>
    </div>
  ) : errorMsg || !qrInfo ? (
    <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 p-8 text-center dark:border-rose-900/50 dark:bg-rose-950/30">
      <AlertTriangle size={26} className="text-rose-600" />
      <div className="text-sm font-semibold text-ink">{errorMsg || "Could not load Store Staff QR."}</div>
      <button
        type="button"
        onClick={() => void fetchStaffQr()}
        className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink cursor-pointer"
      >
        <RefreshCw size={13} /> Retry
      </button>
    </div>
  ) : (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Printable Poster Preview */}
      <div className="lg:col-span-6 flex flex-col items-center">
        <div className="w-full max-w-[360px] overflow-hidden rounded-3xl border-2 border-ink bg-white text-slate-900 shadow-lg">
          <div className="bg-accent px-5 py-5 text-center text-accent-ink">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-0.5 text-[10px] font-bold uppercase tracking-widest">
              <ShieldCheck size={11} /> Store Staff Check-In
            </span>
            <h3 className="mt-2 text-lg font-bold tracking-tight truncate">{displayBranch}</h3>
            {storeCode ? (
              <div className="mt-0.5 font-mono text-[11px] opacity-85">Branch · {storeCode}</div>
            ) : null}
          </div>

          <div className="p-5 text-center space-y-4">
            <div className="relative mx-auto inline-block rounded-2xl border-2 border-slate-900 bg-white p-3 shadow-xs">
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrDataUrl}
                  alt={`Staff Check-In QR for ${displayBranch}`}
                  className={`size-48 object-contain transition ${!qrInfo.staff_qr_enabled ? "opacity-25 grayscale" : ""}`}
                />
              ) : (
                <div className="grid size-48 place-items-center bg-slate-100 text-xs text-slate-400">
                  Generating QR...
                </div>
              )}
              {!qrInfo.staff_qr_enabled ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="rounded-full bg-rose-600 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow-md">
                    QR Paused
                  </span>
                </div>
              ) : null}
            </div>

            {/* 3-Step Visual Guide */}
            <div className="grid grid-cols-3 gap-2 border-t border-slate-200 pt-3.5 text-left">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                <div className="mb-1 flex size-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                  1
                </div>
                <div className="text-[10.5px] font-bold text-slate-900 leading-tight">Scan Store QR</div>
                <div className="mt-0.5 text-[9.5px] text-slate-500 leading-tight">Use phone camera at store</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                <div className="mb-1 flex size-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                  2
                </div>
                <div className="text-[10.5px] font-bold text-slate-900 leading-tight">Staff Sign In</div>
                <div className="mt-0.5 text-[9.5px] text-slate-500 leading-tight">Email+Password or Mobile+OTP</div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
                <div className="mb-1 flex size-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                  3
                </div>
                <div className="text-[10.5px] font-bold text-slate-900 leading-tight">Check-In Hub</div>
                <div className="mt-0.5 text-[9.5px] text-slate-500 leading-tight">Attendance, Leave &amp; Details</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Controls, Status & Export */}
      <div className="lg:col-span-6 space-y-4">
        {/* Status & Enable Toggle Card */}
        <div className="rounded-2xl border border-line bg-bg/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Building2 size={16} className="text-accent" />
              <div>
                <div className="text-[13px] font-semibold text-ink">{displayBranch}</div>
                <div className="text-[11.5px] text-muted">
                  {qrInfo.staff_qr_rotated_at
                    ? `Last rotated ${formatDateTimeIST(qrInfo.staff_qr_rotated_at, { showTzSuffix: true })}`
                    : "Active branch check-in QR"}
                </div>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                qrInfo.staff_qr_enabled
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  qrInfo.staff_qr_enabled ? "bg-emerald-500" : "bg-rose-500"
                }`}
              />
              {qrInfo.staff_qr_enabled ? "Active" : "Paused"}
            </span>
          </div>

          {canManage ? (
            <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
              <div>
                <div className="text-[12.5px] font-semibold text-ink">Enable Store Staff QR</div>
                <p className="text-[11.5px] text-muted">
                  Pause anytime to temporarily stop staff QR check-ins at this branch.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={qrInfo.staff_qr_enabled}
                disabled={toggling}
                onClick={() => void handleToggleEnabled()}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                  qrInfo.staff_qr_enabled ? "bg-accent" : "bg-line"
                }`}
              >
                <span
                  className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
                    qrInfo.staff_qr_enabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          ) : null}
        </div>

        {/* Direct Link + Copy + Preview */}
        <div className="space-y-2">
          <label className="block text-[11.5px] font-semibold uppercase tracking-wider text-muted">
            Store Check-In URL
          </label>
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2">
            <code className="flex-1 truncate px-1.5 font-mono text-[11.5px] text-muted">
              {checkinUrl}
            </code>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy"}
            </button>
            <a
              href={checkinUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-accent hover:bg-accent-soft cursor-pointer"
            >
              Preview <ExternalLink size={12} />
            </a>
          </div>
        </div>

        {/* Print & Download CTAs */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={handlePrintPoster}
            disabled={!qrDataUrl}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Printer size={15} />
            Print A4 Poster
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadPng()}
            disabled={!qrDataUrl}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            <Download size={15} />
            Download Poster PNG
          </button>
        </div>

        {/* Security Highlights */}
        <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-3.5 space-y-1.5 dark:border-sky-900/50 dark:bg-sky-950/30">
          <div className="flex items-center gap-2 text-xs font-semibold text-sky-800 dark:text-sky-200">
            <Smartphone size={14} /> How Branch-Gated Staff Check-In Works
          </div>
          <ul className="space-y-1 text-[11.5px] text-muted pl-5 list-disc">
            <li>Only active employees of your store can sign in after scanning this poster.</li>
            <li>Attendance punches automatically tag this branch &amp; <strong className="text-ink">Store QR</strong> source.</li>
            <li>Rotate the QR anytime if a poster photo is shared outside the store.</li>
          </ul>
        </div>

        {/* Rotate QR Danger Zone */}
        {canManage ? (
          <div className="rounded-2xl border border-line bg-surface p-4">
            {!confirmRotate ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[12.5px] font-semibold text-ink">Rotate / Regenerate QR Code</div>
                  <p className="text-[11.5px] text-muted">
                    Generates a fresh token and immediately invalidates all old printed posters.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmRotate(true)}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <RotateCcw size={13} />
                  Rotate QR
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>
                    <strong>Confirm QR Rotation:</strong> Existing printed posters for{" "}
                    <strong>{displayBranch}</strong> will stop working immediately. Reprint after rotating.
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => setConfirmRotate(false)}
                    className="h-8 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => void handleRotateQr()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                  >
                    {rotating ? <RefreshCw size={12} className="animate-spin" /> : <UserCheck size={12} />}
                    {rotating ? "Rotating..." : "Yes, Rotate Now"}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );

  if (inModal) {
    return content;
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-line bg-surface shadow-2xs">
      {stores && stores.length > 1 && onChangeStore ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-3.5 bg-bg/40">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted">
            <Building2 size={14} className="text-accent" />
            <span>Select Store Branch</span>
          </div>
          <select
            value={storeId}
            onChange={(e) => onChangeStore(e.target.value)}
            aria-label="Select store branch"
            className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none focus:border-accent cursor-pointer"
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {s.code ? `(${s.code})` : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="p-6">{content}</div>
    </div>
  );
}

export function StaffQrPosterModal({
  storeId,
  storeName,
  storeCode,
  stores,
  onChangeStore,
  open,
  onClose,
}: {
  storeId: string;
  storeName: string;
  storeCode?: string;
  stores?: StaffQrStoreOption[];
  onChangeStore?: (nextStoreId: string) => void;
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-xs">
              <QrCode size={19} />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold text-ink truncate">
                Store Staff Check-In QR Poster
              </h2>
              <p className="text-[12px] text-muted truncate">
                Branch-gated staff attendance, leave requests, and payslips — display inside your store.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {stores && stores.length > 1 && onChangeStore ? (
              <select
                value={storeId}
                onChange={(e) => onChangeStore(e.target.value)}
                aria-label="Select store branch"
                className="h-9 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink outline-none focus:border-accent cursor-pointer"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.code ? `(${s.code})` : ""}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="grid size-8 place-items-center rounded-full bg-surface-muted text-muted hover:text-ink cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          <StaffQrPosterView
            storeId={storeId}
            storeName={storeName}
            storeCode={storeCode}
            stores={stores}
            onChangeStore={onChangeStore}
            active={open}
            inModal
          />
        </div>
      </div>
    </div>
  );
}

"use client";

import { PageHeader, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Info,
  Layers,
  PackageCheck,
  Palette,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserCheck,
  Wallet,
} from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";

type StoreBranch = {
  id: string;
  name: string;
  code: string;
  public_slug?: string;
  is_default: boolean;
};

type StaffQrState = {
  staff_qr_token: string;
  staff_qr_enabled: boolean;
  staff_qr_rotated_at: string | null;
};

const QUICK_STYLES = [
  { id: "violet", label: "Violet", fg: "#6d28d9", bg: "#FFFFFF" },
  { id: "slate", label: "Slate", fg: "#0f172a", bg: "#FFFFFF" },
  { id: "sky", label: "Sky", fg: "#0284c7", bg: "#FFFFFF" },
  { id: "emerald", label: "Emerald", fg: "#059669", bg: "#FFFFFF" },
];

function readCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function QrBuilderPage() {
  const [branches, setBranches] = useState<StoreBranch[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [qrType, setQrType] = useState<"general" | "counter" | "staff">("general");
  const [selectedCounter, setSelectedCounter] = useState<string>("C1");

  // Store Staff QR state
  const [staffQr, setStaffQr] = useState<StaffQrState | null>(null);
  const [loadingStaffQr, setLoadingStaffQr] = useState(false);
  const [staffQrBusy, setStaffQrBusy] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);

  // Styling
  const [activeStyle, setActiveStyle] = useState("violet");
  const [fgColor, setFgColor] = useState("#6d28d9");
  const [bgColor, setBgColor] = useState("#FFFFFF");
  const [sizePreset, setSizePreset] = useState<"small" | "medium" | "large" | "print">("medium");
  const [showStoreName, setShowStoreName] = useState(true);
  const [largeLogo, setLargeLogo] = useState(true);

  // QR outputs
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrSvgString, setQrSvgString] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);

  const printAreaRef = useRef<HTMLDivElement>(null);

  // Load branches
  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/v1/stores", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (res.ok) {
          const body = await res.json();
          const list: StoreBranch[] = body.data?.stores ?? [];
          setBranches(list);
          const def = list.find((b) => b.is_default) ?? list[0];
          if (def) setSelectedBranchId(def.id);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const activeBranch = branches.find((b) => b.id === selectedBranchId) ?? branches[0];

  const loadStaffQr = useCallback(async (branchId: string) => {
    if (!branchId) return;
    setLoadingStaffQr(true);
    setConfirmRotate(false);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(branchId)}/staff-qr`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        setStaffQr(null);
        return;
      }
      const body = await res.json().catch(() => null);
      const d = body?.data ?? body;
      if (d?.staff_qr_token) {
        setStaffQr({
          staff_qr_token: String(d.staff_qr_token),
          staff_qr_enabled: d.staff_qr_enabled !== false,
          staff_qr_rotated_at: d.staff_qr_rotated_at ?? null,
        });
      } else {
        setStaffQr(null);
      }
    } catch {
      setStaffQr(null);
    } finally {
      setLoadingStaffQr(false);
    }
  }, []);

  useEffect(() => {
    if (qrType === "staff" && selectedBranchId) {
      void loadStaffQr(selectedBranchId);
    }
  }, [qrType, selectedBranchId, loadStaffQr]);

  // Compute live target URL
  const targetUrl = (() => {
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : (process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim()
            ? `https://${process.env.NEXT_PUBLIC_BRAND_DOMAIN.trim()}`
            : "");
    if (qrType === "staff") {
      if (!staffQr?.staff_qr_token) return "";
      return `${origin}/staff-checkin/${encodeURIComponent(staffQr.staff_qr_token)}`;
    }
    const slug = activeBranch?.public_slug || activeBranch?.code || "";
    let base = `${origin}/store/${encodeURIComponent(slug)}`;
    if (qrType === "counter") {
      base += `?counter=${encodeURIComponent(selectedCounter)}`;
    }
    return base;
  })();

  // Render QR Code whenever parameters change
  useEffect(() => {
    if (!targetUrl) {
      setQrDataUrl("");
      setQrSvgString("");
      return;
    }

    const pxMap = {
      small: 300,
      medium: 400,
      large: 800,
      print: 1200,
    };
    const width = pxMap[sizePreset];

    void QRCode.toDataURL(targetUrl, {
      width,
      margin: 1,
      errorCorrectionLevel: qrType === "staff" ? "H" : "M",
      color: {
        dark: fgColor,
        light: bgColor,
      },
    }).then(setQrDataUrl);

    void QRCode.toString(targetUrl, {
      type: "svg",
      width,
      margin: 1,
      errorCorrectionLevel: qrType === "staff" ? "H" : "M",
      color: {
        dark: fgColor,
        light: bgColor,
      },
    }).then(setQrSvgString);
  }, [targetUrl, fgColor, bgColor, sizePreset, qrType]);

  async function handleToggleStaffQr() {
    if (!selectedBranchId || !staffQr) return;
    const nextEnabled = !staffQr.staff_qr_enabled;
    setStaffQrBusy(true);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(selectedBranchId)}/staff-qr`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readCsrf(),
        },
        body: JSON.stringify({ staff_qr_enabled: nextEnabled }),
      });
      if (!res.ok) {
        notify.error("Could not update Store Staff QR status.");
        return;
      }
      setStaffQr((prev) => (prev ? { ...prev, staff_qr_enabled: nextEnabled } : prev));
      notify.success(nextEnabled ? "Store Staff QR enabled." : "Store Staff QR paused.");
    } finally {
      setStaffQrBusy(false);
    }
  }

  async function handleRotateStaffQr() {
    if (!selectedBranchId) return;
    setStaffQrBusy(true);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(selectedBranchId)}/staff-qr/rotate`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readCsrf(),
        },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not rotate Store Staff QR.");
        return;
      }
      const d = body?.data ?? body;
      setStaffQr({
        staff_qr_token: String(d.staff_qr_token),
        staff_qr_enabled: d.staff_qr_enabled !== false,
        staff_qr_rotated_at: d.staff_qr_rotated_at ?? new Date().toISOString(),
      });
      setConfirmRotate(false);
      notify.success("Store Staff QR rotated! Reprint and replace old branch posters.");
    } finally {
      setStaffQrBusy(false);
    }
  }

  function handleQuickStyle(s: (typeof QUICK_STYLES)[0]) {
    setActiveStyle(s.id);
    setFgColor(s.fg);
    setBgColor(s.bg);
  }

  function handleCopy() {
    if (!targetUrl) return;
    void navigator.clipboard.writeText(targetUrl);
    setCopied(true);
    notify.success("QR link copied to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  }

  function handleDownloadPng() {
    if (!qrDataUrl) return;
    const prefix = qrType === "staff" ? "selfx-staff-checkin-qr" : "selfx-store-qr";
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = `${prefix}-${activeBranch?.code || "branch"}.png`;
    a.click();
  }

  function handleDownloadSvg() {
    if (!qrSvgString) return;
    const prefix = qrType === "staff" ? "selfx-staff-checkin-qr" : "selfx-store-qr";
    const blob = new Blob([qrSvgString], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${prefix}-${activeBranch?.code || "branch"}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handlePrint() {
    window.print();
  }

  return (
    <div className="space-y-6">
      {/* Print Stylesheet */}
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden;
          }
          #print-standee-card,
          #print-standee-card * {
            visibility: visible;
          }
          #print-standee-card {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 20px;
            box-shadow: none;
            border: 1px solid #ccc;
          }
        }
      `}</style>

      <PageHeader
        icon={<QrCode size={20} />}
        title="QR Code Builder"
        description="Generate printable QR standees for your online storefront, POS counter pickup, and branch-gated Store Staff Check-In."
      />

      {/* Informative Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200 shadow-2xs">
        <Info size={17} className="mt-0.5 text-sky-600 dark:text-sky-400 shrink-0" />
        <div className="leading-relaxed">
          <span className="font-semibold">Where to use QR codes:</span> Print a{" "}
          <strong>General Storefront</strong> or <strong>POS Counter</strong> standee so shoppers can browse &amp; pay on their phone, or choose{" "}
          <strong>Store Staff Check-In QR</strong> to print an internal staff attendance, leave, and payslip poster for each branch.
        </div>
      </div>

      {/* Two Column Layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Settings Panel */}
        <div className="space-y-5 lg:col-span-7">
          {/* Section 1: What should this QR open? */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center gap-2.5 mb-3">
              <div className="flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent border border-accent/20 shadow-2xs">
                <QrCode size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">What should this QR open?</h2>
                <p className="text-[11.5px] text-muted">
                  Pick a branch, then choose customer shopping QR or internal Store Staff Check-In QR.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 mt-4">
              {/* Option 1: General Storefront */}
              <button
                type="button"
                onClick={() => setQrType("general")}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition-all ${
                  qrType === "general"
                    ? "border-accent bg-accent-soft/50 ring-1 ring-accent"
                    : "border-line bg-surface hover:bg-bg"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink shadow-2xs">
                    <Store size={15} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">General Storefront</div>
                    <div className="text-[11px] text-muted leading-snug">Online catalog &amp; pickup</div>
                  </div>
                </div>
              </button>

              {/* Option 2: POS Counter QR */}
              <button
                type="button"
                onClick={() => setQrType("counter")}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition-all ${
                  qrType === "counter"
                    ? "border-accent bg-accent-soft/50 ring-1 ring-accent"
                    : "border-line bg-surface hover:bg-bg"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-muted text-ink shadow-2xs">
                    <Layers size={15} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">POS Counter QR</div>
                    <div className="text-[11px] text-muted leading-snug">Links orders to a counter</div>
                  </div>
                </div>
              </button>

              {/* Option 3: Store Staff Check-In QR */}
              <button
                type="button"
                onClick={() => setQrType("staff")}
                className={`cursor-pointer rounded-xl border p-3.5 text-left transition-all ${
                  qrType === "staff"
                    ? "border-accent bg-accent-soft/50 ring-1 ring-accent"
                    : "border-line bg-surface hover:bg-bg"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white shadow-2xs">
                    <UserCheck size={15} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">Store Staff Check-In</div>
                    <div className="text-[11px] text-muted leading-snug">Attendance, leave &amp; slips</div>
                  </div>
                </div>
              </button>
            </div>

            {/* Branch Selector Dropdown */}
            <div className="mt-4 pt-4 border-t border-line/70">
              <label className="block text-xs font-semibold text-ink">Branch Location</label>
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                disabled={loading}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink focus:border-accent focus:outline-hidden cursor-pointer"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code}){b.is_default ? " — Default" : ""}
                  </option>
                ))}
              </select>
            </div>

            {/* Counter Selector if Counter QR */}
            {qrType === "counter" ? (
              <div className="mt-3">
                <label className="block text-xs font-semibold text-ink">POS Counter / Register Code</label>
                <input
                  type="text"
                  value={selectedCounter}
                  onChange={(e) => setSelectedCounter(e.target.value.toUpperCase())}
                  placeholder="e.g. C1, C2, COUNTER-A"
                  className="mt-1.5 h-10 w-full font-mono uppercase rounded-xl border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-hidden"
                />
              </div>
            ) : null}

            {/* Store Staff QR Security Controls */}
            {qrType === "staff" ? (
              <div className="mt-4 rounded-xl border border-line bg-bg/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck size={15} className="text-accent" />
                    <span className="text-xs font-semibold text-ink">Branch Staff Check-In QR Controls</span>
                  </div>
                  {loadingStaffQr ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                      <RefreshCw size={12} className="animate-spin" /> Loading...
                    </span>
                  ) : staffQr ? (
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        staffQr.staff_qr_enabled
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                      }`}
                    >
                      {staffQr.staff_qr_enabled ? "Active" : "Paused"}
                    </span>
                  ) : null}
                </div>

                {staffQr ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-[11.5px] text-muted">
                        {staffQr.staff_qr_rotated_at
                          ? `Last rotated ${new Date(staffQr.staff_qr_rotated_at).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}`
                          : "Display this poster inside the store staff counter."}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={staffQrBusy}
                          onClick={() => void handleToggleStaffQr()}
                          className="h-8 rounded-lg border border-line bg-surface px-3 text-[11.5px] font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
                        >
                          {staffQr.staff_qr_enabled ? "Pause QR" : "Enable QR"}
                        </button>
                        {!confirmRotate ? (
                          <button
                            type="button"
                            disabled={staffQrBusy}
                            onClick={() => setConfirmRotate(true)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <RotateCcw size={12} /> Rotate Token
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={staffQrBusy}
                              onClick={() => setConfirmRotate(false)}
                              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-muted cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={staffQrBusy}
                              onClick={() => void handleRotateStaffQr()}
                              className="h-8 rounded-lg bg-rose-600 px-3 text-[11px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                            >
                              Confirm Rotate
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : !loadingStaffQr ? (
                  <p className="text-xs text-muted">
                    Store Staff QR is not initialized for this branch yet. Select another branch or check store settings.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Section 2: Look & size */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2.5 mb-2">
              <div className="flex size-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60 shadow-2xs">
                <Palette size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">Look &amp; size</h2>
                <p className="text-[11.5px] text-muted">Colors, branding, and download resolution for printing.</p>
              </div>
            </div>

            {/* Quick styles */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted mb-2">
                Quick Styles
              </label>
              <div className="grid grid-cols-4 gap-2.5">
                {QUICK_STYLES.map((style) => (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => handleQuickStyle(style)}
                    className={`flex flex-col items-center justify-center rounded-xl border p-2.5 transition-all cursor-pointer ${
                      activeStyle === style.id
                        ? "border-accent bg-accent-soft/50 ring-1 ring-accent shadow-xs"
                        : "border-line bg-surface hover:bg-bg"
                    }`}
                  >
                    <span className="size-4 rounded-sm mb-1.5 shadow-xs" style={{ backgroundColor: style.fg }} />
                    <span className="text-[11px] font-semibold text-ink">{style.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Foreground & Background Pickers */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink">Foreground</label>
                <div className="mt-1.5 flex h-10 items-center overflow-hidden rounded-xl border border-line bg-surface px-2 gap-2">
                  <input
                    type="color"
                    value={fgColor}
                    onChange={(e) => {
                      setFgColor(e.target.value);
                      setActiveStyle("custom");
                    }}
                    className="size-6 rounded border-0 bg-transparent cursor-pointer"
                  />
                  <input
                    type="text"
                    value={fgColor}
                    onChange={(e) => {
                      setFgColor(e.target.value);
                      setActiveStyle("custom");
                    }}
                    className="flex-1 font-mono text-xs text-ink uppercase bg-transparent outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">Background</label>
                <div className="mt-1.5 flex h-10 items-center overflow-hidden rounded-xl border border-line bg-surface px-2 gap-2">
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => {
                      setBgColor(e.target.value);
                      setActiveStyle("custom");
                    }}
                    className="size-6 rounded border-0 bg-transparent cursor-pointer"
                  />
                  <input
                    type="text"
                    value={bgColor}
                    onChange={(e) => {
                      setBgColor(e.target.value);
                      setActiveStyle("custom");
                    }}
                    className="flex-1 font-mono text-xs text-ink uppercase bg-transparent outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Size Presets */}
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-semibold text-ink">Download resolution</span>
                <span className="font-mono text-muted text-[11px]">
                  {sizePreset === "small"
                    ? "300 × 300 px"
                    : sizePreset === "medium"
                    ? "400 × 400 px"
                    : sizePreset === "large"
                    ? "800 × 800 px"
                    : "1200 × 1200 px (300 DPI Print)"}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(["small", "medium", "large", "print"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSizePreset(s)}
                    className={`rounded-xl border py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                      sizePreset === s
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line text-muted hover:text-ink"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {/* Toggles */}
            <div className="space-y-3 pt-2 border-t border-line/70">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-ink">Show store name</div>
                  <div className="text-[11px] text-muted">Hide the name when your logo already includes branding.</div>
                </div>
                <input
                  type="checkbox"
                  checked={showStoreName}
                  onChange={(e) => setShowStoreName(e.target.checked)}
                  className="size-4 accent-accent cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-ink">Large centered mark</div>
                  <div className="text-[11px] text-muted">Show a bigger brand badge centered at the top of the card.</div>
                </div>
                <input
                  type="checkbox"
                  checked={largeLogo}
                  onChange={(e) => setLargeLogo(e.target.checked)}
                  className="size-4 accent-accent cursor-pointer"
                />
              </div>
            </div>

            {/* Scanning Tip */}
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200 shadow-2xs">
              <AlertTriangle size={17} className="mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="leading-relaxed">
                <span className="font-semibold">Scanning tip:</span> Dark code on a light background works best. Avoid low-contrast pairs and glossy laminates that reflect phone flash.
              </div>
            </div>
          </div>
        </div>

        {/* Right Live Standee Card Preview */}
        <div className="space-y-4 lg:col-span-5 lg:sticky lg:top-6 lg:self-start">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">
            {qrType === "staff"
              ? "Store Staff Check-In Poster Preview"
              : qrType === "counter"
              ? "POS Counter Card Preview"
              : "Storefront QR Card Preview"}
          </div>

          {/* Printable Card Preview */}
          <div
            id="print-standee-card"
            ref={printAreaRef}
            className="relative mx-auto flex w-full max-w-[350px] flex-col items-center rounded-3xl border-2 border-slate-900 bg-white p-6 text-center text-slate-900 shadow-xl"
          >
            {/* Brand / Badge */}
            <div>
              <div
                className={`mx-auto flex items-center justify-center rounded-2xl text-white font-bold shadow-sm ${
                  qrType === "staff" ? "bg-accent" : "bg-sky-600"
                } ${largeLogo ? "size-12 text-xl" : "size-10 text-base"}`}
              >
                {qrType === "staff" ? <UserCheck size={largeLogo ? 22 : 18} /> : "SX"}
              </div>
              {showStoreName ? (
                <div className="mt-2 text-sm font-bold tracking-tight text-slate-900 uppercase">
                  {activeBranch?.name || "Retail Store"}
                </div>
              ) : null}
            </div>

            {/* Headline */}
            <div className="mt-1.5">
              <h3 className="text-lg font-bold tracking-tight text-slate-900 uppercase">
                {qrType === "staff" ? "Staff Check-In Hub" : "Scan to Shop & Pay"}
              </h3>
              <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
                {qrType === "staff"
                  ? `Attendance · Leave · Payslips • ${activeBranch?.name || "Branch"}`
                  : qrType === "counter"
                  ? `POS Counter ${selectedCounter} • ${activeBranch?.name || "Branch"}`
                  : `Online Storefront • ${activeBranch?.name || "Branch"}`}
              </p>
            </div>

            {/* QR Code */}
            <div className="my-3.5 rounded-2xl border-2 border-slate-900 p-2.5 bg-white shadow-sm">
              {qrDataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrDataUrl}
                  alt={qrType === "staff" ? "Store Staff Check-In QR Code" : "Storefront QR Code"}
                  className={`size-40 object-contain ${
                    qrType === "staff" && staffQr && !staffQr.staff_qr_enabled ? "opacity-25 grayscale" : ""
                  }`}
                />
              ) : (
                <div className="size-40 bg-slate-100 flex items-center justify-center text-xs text-slate-400">
                  {loadingStaffQr ? "Loading Staff QR..." : "Generating QR..."}
                </div>
              )}
            </div>

            {/* Instructions */}
            {qrType === "staff" ? (
              <div className="w-full border-t border-slate-200 pt-3">
                <div className="text-[9.5px] font-bold tracking-widest text-slate-400 uppercase">
                  Authorized Store Staff Only
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-[9.5px] font-semibold text-slate-700">
                  <div className="rounded-lg bg-slate-50 p-1.5">
                    <div className="text-accent font-bold">1. SCAN</div>
                    <div className="text-[8.5px] font-normal text-slate-500">Branch QR</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-1.5">
                    <div className="text-accent font-bold">2. SIGN IN</div>
                    <div className="text-[8.5px] font-normal text-slate-500">Email / OTP</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-1.5">
                    <div className="text-accent font-bold">3. CHECK IN</div>
                    <div className="text-[8.5px] font-normal text-slate-500">Shift &amp; Leave</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="w-full border-t border-slate-200 pt-2.5">
                <div className="text-[9.5px] font-semibold tracking-widest text-slate-400 uppercase">
                  Fast • Easy • Contactless
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[9px] font-semibold text-slate-700">
                  <div>
                    <div className="mx-auto flex size-6 items-center justify-center rounded-full border border-accent text-accent mb-0.5">
                      <QrCode size={11} />
                    </div>
                    <div>1. SCAN</div>
                  </div>
                  <div>
                    <div className="mx-auto flex size-6 items-center justify-center rounded-full border border-accent text-accent mb-0.5">
                      <ShoppingBag size={11} />
                    </div>
                    <div>2. SHOP</div>
                  </div>
                  <div>
                    <div className="mx-auto flex size-6 items-center justify-center rounded-full border border-accent text-accent mb-0.5">
                      <Wallet size={11} />
                    </div>
                    <div>3. PAY</div>
                  </div>
                  <div>
                    <div className="mx-auto flex size-6 items-center justify-center rounded-full border border-accent text-accent mb-0.5">
                      <PackageCheck size={11} />
                    </div>
                    <div>4. COLLECT</div>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-4 text-[9.5px] font-medium text-slate-400">
              {qrType === "staff"
                ? "Display inside staff entry or POS counter area"
                : "Thank You — Enjoy your shopping"}
            </div>
          </div>

          {/* URL Box & Copy + Preview */}
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2 shadow-2xs">
            <span className="flex-1 truncate font-mono text-[11px] text-muted pl-1">
              {targetUrl || "Waiting for QR link..."}
            </span>
            <button
              type="button"
              disabled={!targetUrl}
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:bg-surface-muted transition-colors cursor-pointer disabled:opacity-40"
            >
              {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              Copy
            </button>
            {targetUrl ? (
              <a
                href={targetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg px-2.5 py-1 text-xs font-semibold text-accent hover:bg-accent-soft transition-colors cursor-pointer"
              >
                Open <ExternalLink size={11} />
              </a>
            ) : null}
          </div>

          {/* Action Buttons */}
          <div className="space-y-2">
            <button
              type="button"
              disabled={!qrDataUrl}
              onClick={handlePrint}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn text-xs font-semibold text-accent-ink shadow-xs transition-opacity hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <Printer size={15} />
              {qrType === "staff" ? "Print Store Staff QR Poster" : "Print Standee QR Card"}
            </button>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={!qrDataUrl}
                onClick={handleDownloadPng}
                className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download size={13} className="text-muted" />
                Download PNG
              </button>
              <button
                type="button"
                disabled={!qrSvgString}
                onClick={handleDownloadSvg}
                className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Download size={13} className="text-muted" />
                Download SVG
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

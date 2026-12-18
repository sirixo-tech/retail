"use client";

import { Button, PageHeader, useToast } from "@selfx/ui";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
  Monitor,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Tablet,
  Trash2,
  Unlink,
  Wifi,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  TerminalHealthBadge,
  TerminalHealthInspectorButton,
  TerminalHealthModal,
  formatCardConnectionSubtext,
  resolveHealthStatus,
  type TerminalHealthStatus,
} from "../components/terminal-health-modal";

type Terminal = {
  id: string;
  name: string;
  code: string;
  kind?: string;
  status: string;
  has_pin?: boolean;
  auto_lock_enabled?: boolean;
  auto_lock_minutes?: number;
  is_paired: boolean;
  health_status?: TerminalHealthStatus | null;
  paired_at?: string | null;
  last_seen_at?: string | null;
  disconnected_at?: string | null;
  disconnected_from?: string | null;
  disconnected_by?: string | null;
  disconnected_by_name?: string | null;
  device_name?: string | null;
  device_platform?: string | null;
  platform?: string | null;
  app_version?: string | null;
  last_ip?: string | null;
  ip_address?: string | null;
  printer_online?: boolean | null;
  printer_status?: string | null;
  pairing_code?: string | null;
  pairing_expires_at?: string | null;
  customer_display_url: string;
  receipt_printer_id?: string | null;
  receipt_printer?: {
    id: string;
    name: string;
    transport?: string;
    status?: string;
  } | null;
};

type TerminalStats = {
  total: number;
  paired: number;
  unpaired: number;
  branch_name: string;
  branch_code: string;
};

type PrinterOption = {
  id: string;
  name: string;
  transport?: string;
  status?: string;
  is_active?: boolean;
  is_default?: boolean;
};

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function AutoLockFields({
  enabled,
  minutes,
  onToggle,
  onMinutesChange,
}: {
  enabled: boolean;
  minutes: number;
  onToggle: (next: boolean) => void;
  onMinutesChange: (next: number) => void;
}) {
  const presets = [1, 3, 5, 10, 15, 30];
  return (
    <div className="rounded-xl border border-line bg-bg/60 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Clock size={13} className="text-accent shrink-0" />
            <span>Auto-Lock on Inactivity</span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted">
            Automatically locks the POS app register after idle minutes (synced to device).
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={() => onToggle(!enabled)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
            enabled ? "bg-accent" : "bg-line"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
              enabled ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>

      {enabled ? (
        <div className="space-y-2 border-t border-line/70 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-muted">Lock timeout (minutes)</span>
            <input
              type="number"
              min={1}
              max={120}
              value={minutes}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                onMinutesChange(Number.isFinite(n) ? Math.max(1, Math.min(120, n)) : 5);
              }}
              className="h-8 w-20 rounded-lg border border-line bg-surface px-2 text-center font-mono text-xs font-semibold text-ink focus:border-accent focus:outline-hidden"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onMinutesChange(m)}
                className={`cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                  minutes === m
                    ? "border-accent bg-accent text-white"
                    : "border-line bg-surface text-ink hover:bg-surface-muted"
                }`}
              >
                {m}m
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function PosTerminalsPage() {
  const { showToast } = useToast();
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [stats, setStats] = useState<TerminalStats>({
    total: 0,
    paired: 0,
    unpaired: 0,
    branch_name: "",
    branch_code: "",
  });
  const [loading, setLoading] = useState(true);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modals
  const [openAddModal, setOpenAddModal] = useState(false);
  const [openPairModal, setOpenPairModal] = useState(false);
  const [openEditModal, setOpenEditModal] = useState(false);
  const [openPinModal, setOpenPinModal] = useState(false);
  const [unpairTarget, setUnpairTarget] = useState<Terminal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Terminal | null>(null);
  const [selectedTerminal, setSelectedTerminal] = useState<Terminal | null>(null);
  const [healthTarget, setHealthTarget] = useState<Terminal | null>(null);

  // Form Fields
  const [printers, setPrinters] = useState<PrinterOption[]>([]);
  const [terminalName, setTerminalName] = useState("");
  const [terminalCode, setTerminalCode] = useState("");
  const [terminalStatus, setTerminalStatus] = useState<"active" | "inactive">("active");
  const [terminalPin, setTerminalPin] = useState("");
  const [autoLockEnabled, setAutoLockEnabled] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] = useState(5);
  const [receiptPrinterId, setReceiptPrinterId] = useState("");
  const [pairingInputCode, setPairingInputCode] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [generatedPin, setGeneratedPin] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadTerminals = useCallback(async () => {
    setLoading(true);
    try {
      const storesRes = await fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!storesRes.ok) return;
      const storesBody = await storesRes.json();
      const activeStoreId =
        storesBody.data?.stats?.active_location_id || storesBody.data?.stores?.[0]?.id;

      if (activeStoreId) {
        setStoreId(activeStoreId);
        const [res, prnRes] = await Promise.all([
          fetch(`/api/v1/stores/${activeStoreId}/terminals?kind=pos`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }),
          fetch(`/api/v1/printers?store_id=${encodeURIComponent(activeStoreId)}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
        ]);
        if (res.ok) {
          const body = await res.json();
          setTerminals(body.data?.pos_terminals ?? body.data?.terminals ?? []);
          if (body.data?.stats) {
            setStats(body.data.stats);
          }
        }
        if (prnRes?.ok) {
          const prnBody = (await prnRes.json().catch(() => null)) as { data?: PrinterOption[] } | null;
          setPrinters(Array.isArray(prnBody?.data) ? prnBody.data : []);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTerminals();
  }, [loadTerminals]);

  async function resolveActiveStoreId(): Promise<string | null> {
    if (storeId) return storeId;
    const storesRes = await fetch("/api/v1/stores", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const storesBody = await storesRes.json().catch(() => null);
    return storesBody?.data?.stats?.active_location_id || storesBody?.data?.stores?.[0]?.id || null;
  }

  function handleOpenPair(t: Terminal) {
    setSelectedTerminal(t);
    setPairingInputCode("");
    setDeviceName(t.device_name || `Register ${t.code} Tablet`);
    setGeneratedPin(null);
    setOpenPairModal(true);
  }

  function handleOpenEdit(t: Terminal) {
    setSelectedTerminal(t);
    setTerminalName(t.name);
    setTerminalCode(t.code);
    setTerminalStatus(t.status === "inactive" ? "inactive" : "active");
    setTerminalPin("");
    setAutoLockEnabled(Boolean(t.auto_lock_enabled));
    setAutoLockMinutes(Math.max(1, Math.min(120, Number(t.auto_lock_minutes ?? 5) || 5)));
    setReceiptPrinterId(t.receipt_printer_id ?? "");
    setOpenEditModal(true);
  }

  async function handleCreateTerminal(e: FormEvent) {
    e.preventDefault();
    if (terminalPin.length > 0 && terminalPin.length !== 4) {
      showToast("Terminal PIN must be exactly 4 digits.", "error");
      return;
    }
    setSaving(true);
    try {
      const activeStoreId = await resolveActiveStoreId();
      if (!activeStoreId) return;

      const res = await fetch(`/api/v1/stores/${activeStoreId}/terminals`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          name: terminalName.trim(),
          code: terminalCode ? terminalCode.toUpperCase().trim() : undefined,
          kind: "pos",
          pin: terminalPin.length === 4 ? terminalPin : undefined,
          auto_lock_enabled: autoLockEnabled,
          auto_lock_minutes: Math.max(1, Math.min(120, Math.round(autoLockMinutes || 5))),
          receipt_printer_id: receiptPrinterId || null,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not create terminal.", "error");
        return;
      }

      showToast("POS register created.", "ok");
      setOpenAddModal(false);
      setTerminalName("");
      setTerminalCode("");
      setTerminalPin("");
      setAutoLockEnabled(false);
      setAutoLockMinutes(5);
      setReceiptPrinterId("");
      await loadTerminals();
    } catch {
      showToast("An error occurred creating the terminal.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateTerminal(e: FormEvent) {
    e.preventDefault();
    if (!selectedTerminal) return;
    if (terminalPin.length > 0 && terminalPin.length !== 4) {
      showToast("Terminal PIN must be exactly 4 digits.", "error");
      return;
    }
    setSaving(true);
    try {
      const activeStoreId = await resolveActiveStoreId();
      if (!activeStoreId) return;

      const payload: Record<string, unknown> = {
        name: terminalName.trim(),
        code: terminalCode ? terminalCode.toUpperCase().trim() : undefined,
        status: terminalStatus,
        auto_lock_enabled: autoLockEnabled,
        auto_lock_minutes: Math.max(1, Math.min(120, Math.round(autoLockMinutes || 5))),
        receipt_printer_id: receiptPrinterId || null,
      };
      if (terminalPin.length === 4) {
        payload.pin = terminalPin;
      }

      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedTerminal.id}`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify(payload),
        },
      );

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not update terminal.", "error");
        return;
      }

      showToast("POS register updated.", "ok");
      setOpenEditModal(false);
      setTerminalPin("");
      await loadTerminals();
    } catch {
      showToast("An error occurred updating the terminal.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveTerminalPin(e: FormEvent) {
    e.preventDefault();
    if (!selectedTerminal) return;
    if (terminalPin.length > 0 && terminalPin.length !== 4) {
      showToast("Terminal PIN must be exactly 4 digits.", "error");
      return;
    }
    if (!selectedTerminal.has_pin && terminalPin.length !== 4 && !autoLockEnabled) {
      showToast("Enter a 4-digit terminal PIN.", "error");
      return;
    }
    setSaving(true);
    try {
      const activeStoreId = await resolveActiveStoreId();
      if (!activeStoreId) return;

      // 1) Save Auto-Lock schedule onto the terminal (synced to POS App!)
      const secRes = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedTerminal.id}`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({
            name: selectedTerminal.name,
            code: selectedTerminal.code,
            status: selectedTerminal.status === "inactive" ? "inactive" : "active",
            auto_lock_enabled: autoLockEnabled,
            auto_lock_minutes: Math.max(1, Math.min(120, Math.round(autoLockMinutes || 5))),
            ...(terminalPin.length === 4 ? { pin: terminalPin } : {}),
          }),
        },
      );
      if (!secRes.ok) {
        const body = await secRes.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not update terminal security settings.", "error");
        return;
      }
      showToast(
        terminalPin.length === 4
          ? `4-digit PIN & Auto-Lock saved for ${selectedTerminal.name}.`
          : `Auto-Lock settings saved for ${selectedTerminal.name}.`,
        "ok",
      );
      setOpenPinModal(false);
      setTerminalPin("");
      await loadTerminals();
    } finally {
      setSaving(false);
    }
  }

  async function handleClearTerminalPin() {
    if (!selectedTerminal) return;
    setSaving(true);
    try {
      const activeStoreId = await resolveActiveStoreId();
      if (!activeStoreId) return;
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedTerminal.id}/pin`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({ clear: true }),
        },
      );
      if (res.ok) {
        showToast("4-digit terminal PIN removed.", "ok");
      } else {
        showToast("Could not remove terminal PIN.", "error");
      }
      setOpenPinModal(false);
      setTerminalPin("");
      await loadTerminals();
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmUnpairTerminal() {
    if (!unpairTarget) return;
    setSaving(true);
    try {
      const targetStoreId = await resolveActiveStoreId();
      if (!targetStoreId) return;
      const res = await fetch(
        `/api/v1/stores/${targetStoreId}/terminals/${unpairTarget.id}/unpair`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
        },
      );
      if (res.ok) {
        showToast(`Unpaired ${unpairTarget.name}.`, "ok");
        setUnpairTarget(null);
        await loadTerminals();
      } else {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not unpair terminal.", "error");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDeleteTerminal() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      const targetStoreId = await resolveActiveStoreId();
      if (!targetStoreId) return;

      const res = await fetch(`/api/v1/stores/${targetStoreId}/terminals/${deleteTarget.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
      });

      if (res.ok) {
        showToast(`Register ${deleteTarget.name} deleted.`, "ok");
        setDeleteTarget(null);
        await loadTerminals();
      } else {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not delete terminal.", "error");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handlePairSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedTerminal) return;
    setSaving(true);
    try {
      const activeStoreId = await resolveActiveStoreId();
      if (!activeStoreId) return;

      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedTerminal.id}/pair`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({
            code: pairingInputCode ? pairingInputCode.replace(/[^0-9]/g, "") : undefined,
            device_name: deviceName || undefined,
          }),
        },
      );

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Pairing failed. Please check the code.", "error");
        return;
      }

      if (body?.data?.pairing_code) {
        setGeneratedPin(body.data.pairing_code);
        showToast("Pairing code generated.", "ok");
      } else {
        showToast(`Paired ${selectedTerminal.name}.`, "ok");
        setOpenPairModal(false);
        await loadTerminals();
      }
    } catch {
      showToast("An error occurred during pairing.", "error");
    } finally {
      setSaving(false);
    }
  }

  function copyDisplayUrl(t: Terminal) {
    void navigator.clipboard.writeText(t.customer_display_url);
    setCopiedId(t.id);
    showToast("Customer display URL copied.", "ok");
    setTimeout(() => setCopiedId(null), 2000);
  }

  const onlineCount = terminals.filter((t) => resolveHealthStatus(t) === "online").length;
  const unpairedCount = terminals.filter((t) => resolveHealthStatus(t) === "unpaired").length;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<Monitor className="h-5 w-5" />}
        title="POS Terminals & Registers"
        description="Each physical POS counter gets a register code (e.g. T1, T2), live health monitoring, 4-digit security PIN, and a matching dual-screen customer display URL."
        chips={[
          { label: `${terminals.length} registers`, tone: "neutral" },
          { label: `${onlineCount} online`, tone: onlineCount > 0 ? "success" : "neutral" },
          {
            label: `${unpairedCount} unpaired`,
            tone: unpairedCount > 0 ? "warn" : "neutral",
          },
          ...(stats.branch_name
            ? [
                {
                  label: `${stats.branch_name}${stats.branch_code ? ` · ${stats.branch_code}` : ""}`,
                  tone: "accent" as const,
                },
              ]
            : []),
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadTerminals()}
              disabled={loading}
              title="Refresh registers"
              aria-label="Refresh registers"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setTerminalName(`Register ${terminals.length + 1}`);
                setTerminalCode(`T${terminals.length + 1}`);
                setTerminalPin("");
                setAutoLockEnabled(false);
                setAutoLockMinutes(5);
                setReceiptPrinterId("");
                setOpenAddModal(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Add Register
            </Button>
          </div>
        }
      />

      {/* Guidance Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900 shadow-2xs dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-200">
        <Info size={17} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <div className="leading-relaxed">
          <span className="font-semibold">One terminal per POS counter.</span> Staff sign in or pair
          the POS app to a register and open a shift. Click the{" "}
          <span className="font-semibold">Info</span> button on any card to inspect live heartbeats,
          printer status, and connection audit history. Assign receipt printers under{" "}
          <Link href="/printers" className="font-semibold underline hover:opacity-80">
            Printers
          </Link>{" "}
          and route products under{" "}
          <Link href="/inventory/warehouses" className="font-semibold underline hover:opacity-80">
            Warehouses
          </Link>
          .
        </div>
      </div>

      {/* Warning Banner if Unpaired */}
      {unpairedCount > 0 ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900 shadow-2xs dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
          <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="leading-relaxed">
            <span className="font-semibold">Some registers are not paired yet.</span> {unpairedCount}{" "}
            register(s) still need a POS device paired — click Pair tablet on each card below.
          </div>
        </div>
      ) : null}

      {/* Section Subheading */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Registers at this branch</h2>
          <p className="text-xs text-muted">
            {stats.branch_name ? stats.branch_name.toUpperCase() : "—"}
            {stats.branch_code ? ` • ${stats.branch_code}` : ""}
          </p>
        </div>
      </div>

      {/* Terminal Cards Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {loading ? (
          <div className="col-span-2 rounded-2xl border border-line bg-surface p-10 text-center text-muted">
            <RefreshCw size={18} className="mx-auto animate-spin text-accent" />
            <p className="mt-2 text-xs">Loading registers and live terminal health...</p>
          </div>
        ) : terminals.length === 0 ? (
          <div className="col-span-2 rounded-2xl border border-dashed border-line bg-surface p-10 text-center text-muted">
            No POS registers configured at this branch yet. Click &ldquo;Add Register&rdquo; above.
          </div>
        ) : (
          terminals.map((t) => {
            const healthStatus = resolveHealthStatus(t);
            const connectionSubtext = formatCardConnectionSubtext(t);
            return (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-accent/35 hover:shadow-xs"
              >
                <div>
                  {/* Card Top: Code badge, Name, Health pill + Info button */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft font-mono text-xs font-bold text-accent-strong">
                        {t.code}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-ink">{t.name}</div>
                        <div className="truncate text-[11px] text-muted">
                          {t.device_name ? t.device_name : `Code: ${t.code}`}
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-faint">
                          {connectionSubtext}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <TerminalHealthBadge status={healthStatus} />
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                          t.has_pin
                            ? "border-accent/25 bg-accent-soft text-accent-strong"
                            : "border-line bg-surface-muted text-muted"
                        }`}
                      >
                        <Lock size={10} />
                        {t.has_pin ? "PIN" : "No PIN"}
                      </span>
                      {t.auto_lock_enabled ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300"
                          title={`Auto-locks after ${t.auto_lock_minutes ?? 5} minutes of inactivity`}
                        >
                          <Clock size={10} />
                          {t.auto_lock_minutes ?? 5}m
                        </span>
                      ) : null}
                      <TerminalHealthInspectorButton onClick={() => setHealthTarget(t)} />
                    </div>
                  </div>

                  {/* Read-only Receipt Printer Row */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2 text-[11.5px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Printer size={13} className="shrink-0 text-accent" />
                      <span className="truncate font-medium text-ink">
                        {t.receipt_printer
                          ? t.receipt_printer.name
                          : "Branch default receipt printer"}
                      </span>
                    </div>
                    <Link
                      href="/printers"
                      className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                    >
                      Manage in Printers
                      <ExternalLink size={10} />
                    </Link>
                  </div>

                  {/* Customer Display Box */}
                  <div className="mt-2.5 rounded-xl border border-line bg-bg/60 p-2.5">
                    <div className="text-[11px] font-semibold text-muted">
                      Customer display • Dual screen URL
                    </div>
                    <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 sm:flex-nowrap">
                      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">
                        {t.customer_display_url}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyDisplayUrl(t)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink transition hover:bg-surface-muted"
                          title="Copy customer display link"
                        >
                          {copiedId === t.id ? (
                            <Check size={12} className="text-emerald-600" />
                          ) : (
                            <Copy size={12} className="text-muted" />
                          )}
                          Copy link
                        </button>
                        <a
                          href={t.customer_display_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent-soft px-2 text-[11px] font-semibold text-accent-strong transition hover:opacity-90"
                        >
                          <ExternalLink size={12} />
                          Open display
                        </a>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Buttons Row */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                  <div className="flex items-center gap-1.5">
                    {t.is_paired ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => handleOpenPair(t)}>
                          <Wifi size={13} className="text-muted" />
                          Re-pair
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setUnpairTarget(t)}
                          title="Unpair live device"
                        >
                          <Unlink size={12} className="text-amber-600 dark:text-amber-400" />
                          Unpair
                        </Button>
                      </>
                    ) : (
                      <Button variant="primary" size="sm" onClick={() => handleOpenPair(t)}>
                        <Tablet size={13} />
                        Pair tablet
                      </Button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setSelectedTerminal(t);
                        setTerminalPin("");
                        setAutoLockEnabled(Boolean(t.auto_lock_enabled));
                        setAutoLockMinutes(
                          Math.max(1, Math.min(120, Number(t.auto_lock_minutes ?? 5) || 5)),
                        );
                        setOpenPinModal(true);
                      }}
                    >
                      <KeyRound size={12} className="text-muted" />
                      {t.has_pin ? "PIN & Lock" : "Set PIN"}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => handleOpenEdit(t)}>
                      <Pencil size={12} className="text-muted" />
                      Edit
                    </Button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(t)}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-900/70 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
                      title="Delete register"
                      aria-label={`Delete ${t.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Shared Terminal Health & Connection History Inspector Modal */}
      <TerminalHealthModal
        open={Boolean(healthTarget)}
        onClose={() => setHealthTarget(null)}
        scope="store"
        storeId={storeId}
        terminalId={healthTarget?.id ?? null}
        fallback={healthTarget}
      />

      {/* Pair POS Terminal Modal (6-Digit Code) */}
      {openPairModal && selectedTerminal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-accent-ink">
                  <Tablet size={16} />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    Pair Register {selectedTerminal.code} ({selectedTerminal.name})
                  </h3>
                  <p className="text-[11px] text-muted">
                    Zero-credential physical POS hardware pairing.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpenPairModal(false)}
                aria-label="Close pairing dialog"
                title="Close"
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handlePairSubmit} className="mt-4 space-y-4">
              {generatedPin ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-center dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                    Pairing Code Generated Successfully
                  </p>
                  <div className="my-3 font-mono text-3xl font-semibold tracking-widest text-emerald-700 dark:text-emerald-400">
                    {generatedPin}
                  </div>
                  <p className="text-[11px] text-muted">
                    Enter this code on your POS device screen within 10 minutes to link it to{" "}
                    {selectedTerminal.name}.
                  </p>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      Enter 6-Digit Code Displayed on POS Screen
                    </label>
                    <input
                      type="text"
                      maxLength={7}
                      value={pairingInputCode}
                      onChange={(e) => setPairingInputCode(e.target.value)}
                      placeholder="e.g. 742-891"
                      className="mt-1.5 h-12 w-full rounded-xl border border-line bg-bg px-3 text-center font-mono text-xl font-semibold tracking-widest text-ink focus:border-accent focus:outline-hidden"
                    />
                    <p className="mt-1 text-[11px] text-muted">
                      Open the POS terminal app on your Android tablet or Windows register to find this
                      code.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-ink">Device Label</label>
                    <input
                      type="text"
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      placeholder="e.g. Samsung Galaxy Tab S9 - Counter 1"
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink focus:border-accent focus:outline-hidden"
                    />
                  </div>
                </>
              )}

              <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
                {!generatedPin ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPairingInputCode("");
                      void handlePairSubmit({ preventDefault: () => {} } as FormEvent);
                    }}
                    className="cursor-pointer text-xs font-semibold text-accent hover:underline"
                  >
                    Or generate code for tablet
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setOpenPairModal(false)}
                  >
                    Close
                  </Button>
                  {!generatedPin ? (
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={saving || !pairingInputCode.trim()}
                    >
                      {saving ? (
                        <>
                          <RefreshCw size={13} className="animate-spin" />
                          Pairing...
                        </>
                      ) : (
                        <>
                          <Check size={14} />
                          Confirm Pairing
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Add Terminal Modal */}
      {openAddModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">Add POS Register</h3>
              <button
                type="button"
                onClick={() => setOpenAddModal(false)}
                aria-label="Close dialog"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateTerminal} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-ink">Register Name *</label>
                <input
                  type="text"
                  required
                  value={terminalName}
                  onChange={(e) => setTerminalName(e.target.value)}
                  placeholder="e.g. Express Counter / Register 2"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink focus:border-accent focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">Register Code *</label>
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={terminalCode}
                  onChange={(e) => setTerminalCode(e.target.value.toUpperCase())}
                  placeholder="e.g. T2, REG1"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs uppercase text-ink focus:border-accent focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  4-Digit Terminal PIN (Optional)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={terminalPin}
                  onChange={(e) => setTerminalPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="4 digits (e.g. 2580)"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs tracking-widest text-ink focus:border-accent focus:outline-hidden"
                />
                {terminalPin.length > 0 && terminalPin.length !== 4 ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Enter exactly 4 digits or leave blank.
                  </p>
                ) : null}
              </div>

              <AutoLockFields
                enabled={autoLockEnabled}
                minutes={autoLockMinutes}
                onToggle={setAutoLockEnabled}
                onMinutesChange={setAutoLockMinutes}
              />

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Receipt Printer
                </label>
                <select
                  value={receiptPrinterId}
                  onChange={(e) => setReceiptPrinterId(e.target.value)}
                  className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink focus:border-accent focus:outline-hidden"
                >
                  <option value="">Default Store Printer</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_default ? " · Branch Default" : ""}
                      {p.status ? ` (${p.status})` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-muted">
                  Bind this counter to a specific thermal printer, or inherit the branch default.
                </p>
              </div>

              <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-3.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpenAddModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={saving || (terminalPin.length > 0 && terminalPin.length !== 4)}
                >
                  {saving ? "Creating..." : "Create Register"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Edit Terminal Modal */}
      {openEditModal && selectedTerminal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="relative flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-start justify-between border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                  <Monitor size={18} />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-ink">Edit POS Register</h3>
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] font-bold text-ink">
                      {selectedTerminal.code}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Update register identity, status, or set a new 4-digit security PIN.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpenEditModal(false)}
                aria-label="Close edit dialog"
                title="Close"
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form
              id="edit-terminal-form"
              onSubmit={handleUpdateTerminal}
              className="space-y-4 overflow-y-auto px-6 py-5"
            >
              <div>
                <label className="block text-xs font-semibold text-ink">Register Name *</label>
                <input
                  type="text"
                  required
                  value={terminalName}
                  onChange={(e) => setTerminalName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink">Register Code *</label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    value={terminalCode}
                    onChange={(e) => setTerminalCode(e.target.value.toUpperCase())}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs font-bold uppercase text-ink outline-none focus:border-accent"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink">Status</label>
                  <select
                    value={terminalStatus}
                    onChange={(e) =>
                      setTerminalStatus(e.target.value === "inactive" ? "inactive" : "active")
                    }
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  4-Digit Terminal PIN (Optional)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={terminalPin}
                  onChange={(e) => setTerminalPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder={
                    selectedTerminal.has_pin
                      ? "Leave blank to keep existing PIN"
                      : "4 digits (e.g. 2580)"
                  }
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs tracking-widest text-ink outline-none focus:border-accent"
                />
                {terminalPin.length > 0 && terminalPin.length !== 4 ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    PIN must be exactly 4 digits.
                  </p>
                ) : null}
              </div>

              <AutoLockFields
                enabled={autoLockEnabled}
                minutes={autoLockMinutes}
                onToggle={setAutoLockEnabled}
                onMinutesChange={setAutoLockMinutes}
              />

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Receipt Printer
                </label>
                <select
                  value={receiptPrinterId}
                  onChange={(e) => setReceiptPrinterId(e.target.value)}
                  className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="">Default Store Printer</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_default ? " · Branch Default" : ""}
                      {p.status ? ` (${p.status})` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-muted">
                  Receipts and cash drawer kicks from this register route to the selected printer.
                </p>
              </div>
            </form>

            <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-3.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setOpenEditModal(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                form="edit-terminal-form"
                variant="primary"
                size="sm"
                disabled={saving || (terminalPin.length > 0 && terminalPin.length !== 4)}
              >
                {saving ? "Saving..." : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Unpair Confirmation Modal */}
      {unpairTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                <Unlink size={18} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Unpair {unpairTarget.name} ({unpairTarget.code})?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  This immediately revokes the device session on{" "}
                  <span className="font-semibold text-ink">
                    {unpairTarget.device_name || "the connected POS tablet"}
                  </span>
                  . Active checkout on this counter will pause until re-paired.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUnpairTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={saving}
                onClick={() => void handleConfirmUnpairTerminal()}
              >
                {saving ? "Unpairing..." : "Unpair Device"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Terminal Confirmation Modal */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 size={18} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Delete {deleteTarget.name} ({deleteTarget.code})?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Any paired POS device on this register will need to be re-paired to another
                  terminal.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={saving}
                onClick={() => void handleConfirmDeleteTerminal()}
              >
                {saving ? "Deleting..." : "Delete register"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Set / Manage Strict 4-Digit Terminal PIN Modal */}
      {openPinModal && selectedTerminal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <Lock size={15} className="text-accent" />
                <h3 className="text-sm font-semibold text-ink">
                  PIN &amp; Auto-Lock — {selectedTerminal.code}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpenPinModal(false)}
                aria-label="Close PIN dialog"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveTerminalPin} className="mt-4 space-y-3.5">
              <p className="text-xs leading-relaxed text-muted">
                Set an exact 4-digit security PIN and inactivity auto-lock timer synced to{" "}
                <span className="font-semibold text-ink">{selectedTerminal.name}</span>.
              </p>
              <div>
                <label className="block text-xs font-semibold text-ink">
                  4-Digit Terminal PIN {selectedTerminal.has_pin ? "(Leave blank to keep)" : "*"}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required={!selectedTerminal.has_pin && !autoLockEnabled}
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={terminalPin}
                  onChange={(e) => setTerminalPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder={selectedTerminal.has_pin ? "Keep current PIN" : "••••"}
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-bg px-3 text-center font-mono text-lg tracking-[0.4em] text-ink focus:border-accent focus:outline-hidden"
                />
                <p className="mt-1 text-[11px] text-muted">
                  {terminalPin.length > 0
                    ? `${terminalPin.length}/4 digits entered`
                    : selectedTerminal.has_pin
                      ? "Existing 4-digit PIN is active"
                      : "Enter 4 digits to lock this register"}
                </p>
              </div>
              <AutoLockFields
                enabled={autoLockEnabled}
                minutes={autoLockMinutes}
                onToggle={setAutoLockEnabled}
                onMinutesChange={setAutoLockMinutes}
              />
              <div className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-3.5">
                {selectedTerminal.has_pin ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearTerminalPin()}
                    className="cursor-pointer text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                  >
                    Remove PIN
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setOpenPinModal(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={
                      saving ||
                      (terminalPin.length > 0 && terminalPin.length !== 4) ||
                      (!selectedTerminal.has_pin && terminalPin.length !== 4 && !autoLockEnabled)
                    }
                  >
                    {saving ? "Saving..." : "Save Security"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

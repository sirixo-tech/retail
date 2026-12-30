"use client";

import { formatInr } from "@selfx/types";
import { DatePicker, Modal, StatusBadge, StatusStrip, confirmAction, getStatusStyle, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  MapPin,
  Package,
  Printer,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Truck,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { useRealtimeTopic } from "../../../../lib/use-realtime-sse";

interface FleetVehicleOption {
  id: string;
  code?: string | null;
  registration_number?: string | null;
  name?: string | null;
  vehicle_type?: string | null;
  assigned_driver_id?: string | null;
  assigned_driver_name?: string | null;
  assigned_driver_phone?: string | null;
}

interface DriverOption {
  id: string;
  name: string;
  phone?: string | null;
  vehicle_number?: string | null;
}

function formatVehicleLabel(v: FleetVehicleOption): string {
  const plate = (v.registration_number || v.code || "Vehicle").trim();
  const title = (v.name || "").trim();
  const vType = (v.vehicle_type || "").replace(/_/g, " ").trim();
  const base = title && title.toLowerCase() !== plate.toLowerCase() ? `${plate} · ${title}` : plate;
  return vType ? `${base} (${vType})` : base;
}

type TransferDoc = {
  document_number: string;
  transfer: Record<string, any>;
  tenant: { id: string; name: string } | null;
  from_location: Record<string, any> | null;
  to_location: Record<string, any> | null;
  approved_by_name: string | null;
  stages: Array<{ key: string; label: string; completed: boolean; at: string | null }>;
  lines: Array<{
    id: string;
    store_item_id: string;
    sku: string;
    item_name: string;
    unit_cost_paise: number;
    warehouse_on_hand: number;
    bin_locations: Array<{ bin_code: string; zone?: string; qty: number }>;
    requested_qty: number;
    approved_qty: number | null;
    dispatched_qty: number | null;
    received_qty: number | null;
    damaged_qty: number;
    short_qty: number;
    excess_qty: number;
    variance_qty: number;
    discrepancy_reason: string | null;
    batch_number?: string | null;
    manufacturing_date?: string | null;
    expiry_date?: string | null;
    requested_value_paise: number;
    dispatched_value_paise: number;
    received_value_paise: number;
  }>;
  totals: {
    total_requested_qty: number;
    total_approved_qty: number;
    total_dispatched_qty: number;
    total_received_qty: number;
    total_requested_value_paise: number;
    total_dispatched_value_paise: number;
    total_received_value_paise: number;
  };
};

type DiscrepancyResolution = "accept_short" | "restock_source" | "write_off" | "close";

const CANCELLABLE_STATUSES = new Set([
  "draft",
  "requested",
  "approved",
  "picking",
  "in_transit",
  "partially_received",
  "discrepancy_open",
]);

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) || "",
  );
}

export default function TransferQuotationDocumentPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id || "");

  const [doc, setDoc] = useState<TransferDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Stage 2: Approve quantities
  const [approvedQtyMap, setApprovedQtyMap] = useState<Record<string, string>>({});

  // Stage 4: Dispatch logistics & Fleet Trip
  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicleOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [fleetVehicleId, setFleetVehicleId] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState("");
  const [createFleetTrip, setCreateFleetTrip] = useState(true);
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [carrierName, setCarrierName] = useState("");
  const [routeName, setRouteName] = useState("");

  // Stage 5: Store Cross-Check receipt (supports both in_transit & partially_received)
  const [recvMap, setRecvMap] = useState<
    Record<string, { received_qty: string; damaged_qty: string; discrepancy_reason: string }>
  >({});
  const [varianceNotes, setVarianceNotes] = useState("");

  // Discrepancy resolution state
  const [discrepancyResolution, setDiscrepancyResolution] =
    useState<DiscrepancyResolution>("restock_source");
  const [discrepancyNotes, setDiscrepancyNotes] = useState("");

  // NIC E-Way Bill Modal state
  const [ewbOpen, setEwbOpen] = useState(false);
  const [ewbNo, setEwbNo] = useState("");
  const [ewbValidUntil, setEwbValidUntil] = useState("");
  const [ewbTransporterId, setEwbTransporterId] = useState("");
  const [ewbTransporterName, setEwbTransporterName] = useState("");
  const [ewbMode, setEwbMode] = useState("road");
  const [ewbVehicleNo, setEwbVehicleNo] = useState("");
  const [ewbDistanceKm, setEwbDistanceKm] = useState("");
  const [savingEwb, setSavingEwb] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/v1/transfers/${id}/document`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        setLoadError(json?.error?.message || "Transfer document not found.");
        return;
      }
      const d = json.data as TransferDoc;
      setDoc(d);
      const appInit: Record<string, string> = {};
      const recvInit: Record<string, { received_qty: string; damaged_qty: string; discrepancy_reason: string }> = {};
      for (const l of d.lines) {
        appInit[l.id] = String(l.approved_qty ?? l.requested_qty);
        const dispatched = Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? 0);
        const alreadyReceived = Number(l.received_qty ?? 0);
        const alreadyDamaged = Number(l.damaged_qty ?? 0);
        const remaining = Math.max(0, Number((dispatched - alreadyReceived - alreadyDamaged).toFixed(3)));
        recvInit[l.id] = {
          received_qty: String(remaining),
          damaged_qty: "0",
          discrepancy_reason: l.discrepancy_reason || "",
        };
      }
      setApprovedQtyMap(appInit);
      setRecvMap(recvInit);
      setFleetVehicleId(d.transfer.fleet_vehicle_id || "");
      setSelectedDriverId(d.transfer.driver_id || "");
      setVehicleNumber(d.transfer.vehicle_number || "");
      setDriverName(d.transfer.driver_name || "");
      setDriverPhone(d.transfer.driver_phone || "");
      setCarrierName(d.transfer.carrier_name || "");
      setRouteName(d.transfer.route_name || "");
      setEwbNo(d.transfer.eway_bill_no || "");
      setEwbValidUntil(
        d.transfer.eway_bill_valid_until
          ? String(d.transfer.eway_bill_valid_until).slice(0, 10)
          : "",
      );
      setEwbTransporterId(d.transfer.transporter_id || "");
      setEwbTransporterName(d.transfer.transporter_name || "");
      setEwbMode(d.transfer.transport_mode || "road");
      setEwbVehicleNo(d.transfer.vehicle_number || "");
      setEwbDistanceKm(
        d.transfer.approx_distance_km != null ? String(d.transfer.approx_distance_km) : "",
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Load fleet vehicles & drivers for the Dispatch stage panel
  useEffect(() => {
    let active = true;
    void Promise.all([
      fetch("/api/v1/fleet/vehicles", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/v1/fleet/drivers", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/v1/delivery/drivers", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([vehRes, fleetDrvRes, delDrvRes]) => {
      if (!active) return;
      const rawVehicles = vehRes?.data?.vehicles ?? vehRes?.data ?? [];
      setFleetVehicles(Array.isArray(rawVehicles) ? rawVehicles : []);

      const drvMap = new Map<string, DriverOption>();
      const fleetDrvs = Array.isArray(fleetDrvRes?.data?.drivers)
        ? fleetDrvRes.data.drivers
        : Array.isArray(fleetDrvRes?.data)
          ? fleetDrvRes.data
          : [];
      for (const d of fleetDrvs) {
        const did = String(d?.driver_id ?? d?.id ?? "");
        if (!did) continue;
        drvMap.set(did, {
          id: did,
          name: String(d?.name ?? d?.display_name ?? "Driver"),
          phone: d?.phone ? String(d.phone) : null,
          vehicle_number: d?.assigned_vehicle?.registration_number ?? d?.assigned_vehicle?.code ?? null,
        });
      }
      const delDrvs = Array.isArray(delDrvRes?.data?.drivers)
        ? delDrvRes.data.drivers
        : Array.isArray(delDrvRes?.data)
          ? delDrvRes.data
          : [];
      for (const d of delDrvs) {
        const did = String(d?.id ?? d?.driver_id ?? "");
        if (!did || drvMap.has(did)) continue;
        drvMap.set(did, {
          id: did,
          name: String(d?.name ?? d?.display_name ?? "Driver"),
          phone: d?.phone ? String(d.phone) : null,
          vehicle_number: d?.vehicle_number ? String(d.vehicle_number) : null,
        });
      }
      setDrivers(Array.from(drvMap.values()).sort((a, b) => a.name.localeCompare(b.name)));
    });
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to realtime transfer updates
  useRealtimeTopic(
    ["transfer.updated"],
    () => {
      void load();
    },
    { debounceMs: 400 },
  );

  async function advanceStage(stage: "requested" | "approved" | "picking" | "in_transit", e?: FormEvent) {
    e?.preventDefault();
    if (!doc) return;
    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const body: Record<string, any> = { stage };
      if (stage === "approved") {
        const map: Record<string, number> = {};
        for (const [lid, val] of Object.entries(approvedQtyMap)) {
          map[lid] = Number(val || 0);
        }
        body.approved_quantities = map;
      }
      if (stage === "in_transit") {
        body.fleet_vehicle_id = fleetVehicleId || null;
        body.driver_id = selectedDriverId || null;
        body.create_fleet_trip = Boolean(fleetVehicleId || selectedDriverId) ? createFleetTrip : false;
        body.vehicle_number = vehicleNumber.trim() || null;
        body.driver_name = driverName.trim() || null;
        body.driver_phone = driverPhone.trim() || null;
        body.carrier_name = carrierName.trim() || null;
        body.route_name = routeName.trim() || null;
      }
      const res = await fetch(`/api/v1/stores/${doc.transfer.from_store_id}/transfers/${doc.transfer.id}/stage`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not advance transfer stage.");
        return;
      }
      notify.success(
        stage === "requested"
          ? "Draft transfer submitted for approval."
          : stage === "approved"
            ? "Transfer approved by warehouse!"
            : stage === "picking"
              ? "Stock picking started from warehouse bins!"
              : "Stock dispatched! Warehouse inventory deducted; awaiting destination cross-check.",
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function confirmStoreReceipt(e: FormEvent) {
    e.preventDefault();
    if (!doc) return;
    const linesPayload = doc.lines.map((l) => {
      const dispatched = Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? 0);
      const alreadyRec = Number(l.received_qty ?? 0);
      const alreadyDmg = Number(l.damaged_qty ?? 0);
      const fallbackRemaining = Math.max(0, Number((dispatched - alreadyRec - alreadyDmg).toFixed(3)));
      const entry = recvMap[l.id] || {
        received_qty: String(fallbackRemaining),
        damaged_qty: "0",
        discrepancy_reason: "",
      };
      return {
        line_id: l.id,
        received_qty: Math.max(0, Number(entry.received_qty || 0)),
        damaged_qty: Math.max(0, Number(entry.damaged_qty || 0)),
        discrepancy_reason: entry.discrepancy_reason.trim() || null,
      };
    });

    const totalPosted = linesPayload.reduce((sum, l) => sum + l.received_qty + l.damaged_qty, 0);
    if (totalPosted <= 0) {
      notify.error("Enter at least one received or damaged quantity greater than 0.");
      return;
    }

    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${doc.transfer.to_store_id}/transfers/${doc.transfer.id}/receive`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          client_uuid:
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : `tr-rcv-${doc.transfer.id}-${Date.now()}`,
          lines: linesPayload,
          variance_notes: varianceNotes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not confirm store receipt.");
        return;
      }
      notify.success("Store receipt confirmed! Verified good stock has been added to destination inventory.");
      setVarianceNotes("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelTransfer() {
    if (!doc || busy) return;
    const st = String(doc.transfer.status || "");
    const ref = doc.transfer.transfer_number || doc.document_number;
    const isDispatched = ["in_transit", "partially_received", "discrepancy_open"].includes(st);
    const confirmed = await confirmAction({
      title: isDispatched ? "Cancel transfer & return stock?" : "Cancel stock transfer?",
      message: isDispatched
        ? `Cancel ${ref} and restore any unreceived, undamaged units back to ${doc.from_location?.name || "the source location"}?`
        : `Cancel ${ref}? This action cannot be undone.`,
      confirmLabel: isDispatched ? "Cancel & Return Stock" : "Cancel Transfer",
      tone: "danger",
    });
    if (!confirmed) return;

    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${doc.transfer.from_store_id}/transfers/${doc.transfer.id}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          reason: isDispatched
            ? "Cancelled from transfer document; returning unreceived stock to source"
            : "Cancelled from transfer document",
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Could not cancel transfer.");
        return;
      }
      notify.success(
        isDispatched
          ? `Transfer ${ref} cancelled and unreceived stock restored to source.`
          : `Transfer ${ref} cancelled.`,
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveDiscrepancy(e: FormEvent) {
    e.preventDefault();
    if (!doc || busy) return;
    const labels: Record<DiscrepancyResolution, string> = {
      accept_short: "Accept short receipt as final",
      restock_source: "Restock unreceived units back to source warehouse",
      write_off: "Write off shortage as transit shrinkage",
      close: "Close discrepancy without stock adjustment",
    };
    const confirmed = await confirmAction({
      title: "Resolve transfer discrepancy?",
      message: `Apply "${labels[discrepancyResolution]}" for ${doc.transfer.transfer_number || doc.document_number}?`,
      confirmLabel: "Resolve Discrepancy",
      tone: discrepancyResolution === "write_off" ? "danger" : "warning",
    });
    if (!confirmed) return;

    setBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(
        `/api/v1/stores/${doc.transfer.from_store_id}/transfers/${doc.transfer.id}/resolve-discrepancy`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": getCsrfToken(),
          },
          body: JSON.stringify({
            resolution: discrepancyResolution,
            notes: discrepancyNotes.trim() || null,
          }),
        },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Could not resolve transfer discrepancy.");
        return;
      }
      notify.success("Transfer discrepancy resolved and ledger reconciled.");
      setDiscrepancyNotes("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEwb(e: FormEvent) {
    e.preventDefault();
    if (!doc || savingEwb) return;
    setSavingEwb(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/transfers/${encodeURIComponent(doc.transfer.id)}/eway-bill`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          eway_bill_no: ewbNo.trim() || null,
          eway_bill_valid_until: ewbValidUntil || null,
          transporter_id: ewbTransporterId.trim() || null,
          transporter_name: ewbTransporterName.trim() || null,
          transport_mode: ewbMode || "road",
          vehicle_number: ewbVehicleNo.trim() || null,
          approx_distance_km: ewbDistanceKm.trim() ? Number(ewbDistanceKm) : null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not save E-Way Bill details.");
        return;
      }
      notify.success("E-Way Bill details saved on transfer challan.");
      setEwbOpen(false);
      await load();
    } finally {
      setSavingEwb(false);
    }
  }

  if (loading) {
    return <div className="mx-auto h-64 max-w-5xl animate-pulse rounded-2xl bg-surface-muted" />;
  }

  if (!doc) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Link
          href="/inventory/transfers"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Stock Transfers
        </Link>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-[13.5px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          {loadError || "Transfer quotation document not found."}
        </div>
      </div>
    );
  }

  const st = String(doc.transfer.status || "");
  const canCancel = CANCELLABLE_STATUSES.has(st);
  const canReceive = st === "in_transit" || st === "partially_received";
  const hasOpenDiscrepancy =
    st === "discrepancy_open" ||
    (String(doc.transfer.discrepancy_status || "") === "open" &&
      (st === "partially_received" || st === "discrepancy_open"));
  const transferValuePaise = Math.max(
    Number(doc.totals.total_dispatched_value_paise || 0),
    Number(doc.totals.total_requested_value_paise || 0),
  );
  const ewbRequired = transferValuePaise >= 5000000;
  const recordedEwbNo = String(doc.transfer.eway_bill_no || "").trim();

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-12">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href="/inventory/transfers"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Stock Transfers
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <InventoryFeatureGuideButton pageKey="transfers" />
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink hover:bg-surface-muted"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <a
            href={`/api/v1/transfers/${encodeURIComponent(id)}/challan.pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-[12.5px] font-semibold text-emerald-800 transition hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70"
          >
            <Download className="h-3.5 w-3.5" /> Download Challan PDF
          </a>
          <a
            href={`/api/v1/transfers/${encodeURIComponent(id)}/eway-bill.json`}
            download
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 text-[12.5px] font-semibold text-indigo-800 transition hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-950/70"
          >
            <FileCode2 className="h-3.5 w-3.5" /> NIC E-Way Bill JSON
          </a>
          <button
            type="button"
            onClick={() => setEwbOpen(true)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink hover:bg-surface-muted"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-accent" />
            {recordedEwbNo ? `EWB ${recordedEwbNo}` : "Record E-Way Bill"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-95"
          >
            <Printer className="h-3.5 w-3.5" /> Print Slip
          </button>
          {canCancel ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCancelTransfer()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-[12.5px] font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
            >
              <Ban className="h-3.5 w-3.5" /> Cancel Transfer
            </button>
          ) : null}
        </div>
      </div>

      {/* Linked Fleet Trip Banner (shown whenever fleet_trip_id exists) */}
      {doc.transfer.fleet_trip_id ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/75 px-4 py-3.5 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/35 dark:text-emerald-100 print:hidden">
          <div className="flex items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <Radio className="h-4.5 w-4.5 animate-pulse" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 font-bold">
                <span>Live Tracked Fleet Trip Linked</span>
                <span className="rounded-full bg-surface/85 px-2 py-0.5 font-mono text-[10.5px] text-ink">
                  Trip #{String(doc.transfer.fleet_trip_id).slice(0, 8).toUpperCase()}
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] opacity-90">
                {[
                  doc.transfer.vehicle_number && `Vehicle: ${doc.transfer.vehicle_number}`,
                  doc.transfer.driver_name && `Driver: ${doc.transfer.driver_name}`,
                  doc.transfer.driver_phone && doc.transfer.driver_phone,
                  doc.transfer.route_name && `Route: ${doc.transfer.route_name}`,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Active GPS tracking & driver app workflow synced with Fleet Dispatch."}
              </p>
            </div>
          </div>
          <Link
            href="/fleet"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <MapPin className="h-3.5 w-3.5" />
            Track Vehicle on Live Map →
          </Link>
        </div>
      ) : null}

      {/* E-Way Bill Compliance Banner (auto-shown when transfer value >= ₹50,000 or EWB recorded) */}
      {ewbRequired || recordedEwbNo ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
            recordedEwbNo
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/35 dark:text-emerald-200"
              : "border-amber-300 bg-amber-50/80 text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {recordedEwbNo ? (
              <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4.5 w-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                <span>
                  {recordedEwbNo
                    ? `E-Way Bill Recorded: ${recordedEwbNo}`
                    : "E-Way Bill Required (Consignment ≥ ₹50,000)"}
                </span>
                <span className="rounded-full bg-surface/80 px-2 py-0.5 font-mono text-[10.5px] text-ink">
                  Value: {formatInr(transferValuePaise)}
                </span>
              </div>
              <p className="mt-0.5 opacity-90">
                {recordedEwbNo
                  ? [
                      doc.transfer.transporter_name && `Transporter: ${doc.transfer.transporter_name}`,
                      doc.transfer.vehicle_number && `Vehicle: ${doc.transfer.vehicle_number}`,
                      doc.transfer.approx_distance_km && `Distance: ${doc.transfer.approx_distance_km} km`,
                      doc.transfer.eway_bill_valid_until &&
                        `Valid until: ${String(doc.transfer.eway_bill_valid_until).slice(0, 10)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "Linked to NIC GST E-Way Bill."
                  : "Download the NIC-compliant JSON for ewaybillgst.gov.in bulk upload, then save the generated 12-digit EWB No."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 print:hidden">
            <a
              href={`/api/v1/transfers/${encodeURIComponent(id)}/eway-bill.json`}
              download
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink hover:bg-surface-muted"
            >
              <Download className="h-3.5 w-3.5" /> Download JSON
            </a>
            <button
              type="button"
              onClick={() => setEwbOpen(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent px-3 text-[11.5px] font-semibold text-accent-ink hover:opacity-95"
            >
              {recordedEwbNo ? "Edit EWB" : "Enter 12-Digit EWB No."}
            </button>
          </div>
        </div>
      ) : null}

      {/* 6-Stage Progress Tracker */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs print:hidden">
        <StatusStrip status={st} />
        <div className="grid gap-2 p-4 sm:grid-cols-6">
          {doc.stages.map((s) => {
            const isCancelledTransfer = st === "cancelled" || st === "rejected";
            const isDiscrepancyStage =
              hasOpenDiscrepancy && (s.key.includes("receive") || s.key.includes("close") || s.key.includes("discrepancy"));
            const stageTone = isCancelledTransfer && !s.completed
              ? "border-rose-200/80 bg-rose-50/40 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/25 dark:text-rose-300"
              : isDiscrepancyStage
                ? "border-amber-300 bg-amber-50/80 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200"
                : s.completed
                  ? getStatusStyle(s.key || st).pill
                  : "border-line bg-surface-muted/40 text-muted";
            return (
              <div key={s.key} className={`rounded-xl border p-2.5 text-[11.5px] ${stageTone}`}>
                <div className="flex items-center gap-1 font-semibold">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 shrink-0 ${
                      s.completed ? "opacity-90" : "opacity-35"
                    }`}
                  />
                  <span className="truncate">{s.label}</span>
                </div>
                <div className="mt-1 text-[10.5px] opacity-80">
                  {s.at ? new Date(s.at).toLocaleDateString("en-IN") : isCancelledTransfer ? "Cancelled" : "Pending"}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Printable Transfer Quotation & Dispatch Document */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={st} />
        <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wider text-accent">
              <FileText className="h-3.5 w-3.5" /> Stock Transfer Challan &amp; Cross-Check Slip
            </div>
            <h1 className="mt-1 font-mono text-[22px] font-bold text-ink">{doc.document_number}</h1>
            <p className="text-[12.5px] text-muted">
              Transfer Ref: <strong>{doc.transfer.transfer_number}</strong> ·{" "}
              {doc.tenant?.name || "Retail Organization"}
            </p>
          </div>
          <div className="text-right">
            <StatusBadge status={st} pulse={st === "in_transit"} />
            <div className="mt-1.5 text-[12px] text-muted">
              Created: {doc.transfer.created_at ? new Date(doc.transfer.created_at).toLocaleString("en-IN") : "—"}
            </div>
          </div>
        </div>

        {/* Origin / Destination / Logistics Cards */}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1 rounded-xl border border-line bg-bg/50 p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted">
              <Warehouse className="h-3.5 w-3.5 text-accent" /> From Location
            </div>
            <div className="text-[14px] font-bold text-ink">{doc.from_location?.name || "Source"}</div>
            <div className="text-[12px] text-muted">
              {doc.from_location?.address || doc.from_location?.city || "—"}
            </div>
          </div>
          <div className="space-y-1 rounded-xl border border-line bg-bg/50 p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted">
              <MapPin className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> To Location
            </div>
            <div className="text-[14px] font-bold text-ink">{doc.to_location?.name || "Destination"}</div>
            <div className="text-[12px] text-muted">
              {doc.to_location?.address || doc.to_location?.city || "—"}
            </div>
          </div>
          <div className="space-y-1 rounded-xl border border-line bg-bg/50 p-4">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-muted">
              <Truck className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" /> Delivery &amp; Fleet
            </div>
            <div className="text-[13px] font-semibold text-ink">
              {doc.transfer.driver_name || "Unassigned"}{" "}
              {doc.transfer.vehicle_number ? `· ${doc.transfer.vehicle_number}` : ""}
            </div>
            <div className="text-[12px] text-muted">
              {doc.transfer.route_name || "Standard Hub Transfer"}{" "}
              {doc.transfer.driver_phone ? `· ${doc.transfer.driver_phone}` : ""}
            </div>
          </div>
        </div>

        {doc.transfer.notes ? (
          <div className="rounded-xl border border-line bg-bg/60 px-4 py-3 text-xs text-ink">
            <span className="font-bold uppercase tracking-wider text-muted">Notes: </span>
            {doc.transfer.notes}
          </div>
        ) : null}

        {/* Itemized Quotation Table */}
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-line bg-surface-muted/60 text-[11px] uppercase text-muted">
              <tr>
                <th className="px-3.5 py-2.5">Item &amp; SKU</th>
                <th className="px-3.5 py-2.5">Warehouse Bins</th>
                <th className="px-3.5 py-2.5 text-right">Unit Cost</th>
                <th className="px-3.5 py-2.5 text-right">Requested</th>
                <th className="px-3.5 py-2.5 text-right">Approved</th>
                <th className="px-3.5 py-2.5 text-right">Dispatched</th>
                <th className="px-3.5 py-2.5 text-right">Received</th>
                <th className="px-3.5 py-2.5 text-right">Est. Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {doc.lines.map((l) => (
                <tr key={l.id}>
                  <td className="px-3.5 py-3">
                    <div className="font-semibold text-ink">{l.item_name}</div>
                    <div className="font-mono text-[11px] text-muted">{l.sku}</div>
                    {l.batch_number || l.manufacturing_date || l.expiry_date ? (
                      <div className="mt-1 flex flex-wrap gap-1 text-[10px]">
                        {l.batch_number ? (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Batch: {l.batch_number}
                          </span>
                        ) : null}
                        {l.manufacturing_date ? (
                          <span className="rounded bg-surface-muted px-1.5 py-0.5 text-ink-2">
                            Mfg: {String(l.manufacturing_date).slice(0, 10)}
                          </span>
                        ) : null}
                        {l.expiry_date ? (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Exp: {String(l.expiry_date).slice(0, 10)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3.5 py-3">
                    {l.bin_locations.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {l.bin_locations.map((b, idx) => (
                          <span
                            key={idx}
                            className="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                          >
                            {b.bin_code} ({b.qty})
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono">{formatInr(l.unit_cost_paise)}</td>
                  <td className="px-3.5 py-3 text-right font-mono font-semibold">{l.requested_qty}</td>
                  <td className="px-3.5 py-3 text-right font-mono">{l.approved_qty ?? "—"}</td>
                  <td className="px-3.5 py-3 text-right font-mono">{l.dispatched_qty ?? "—"}</td>
                  <td className="px-3.5 py-3 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {l.received_qty ?? "—"}
                    {l.damaged_qty > 0 ? (
                      <div className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                        {l.damaged_qty} damaged
                      </div>
                    ) : null}
                    {l.short_qty > 0 ? (
                      <div className="text-[10.5px] font-semibold text-amber-700 dark:text-amber-400">
                        {l.short_qty} short
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono font-semibold">
                    {formatInr(l.requested_value_paise)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-line bg-surface-muted/40 font-semibold">
              <tr>
                <td colSpan={3} className="px-3.5 py-2.5 text-right text-[12px] uppercase text-muted">
                  Totals
                </td>
                <td className="px-3.5 py-2.5 text-right font-mono">{doc.totals.total_requested_qty}</td>
                <td className="px-3.5 py-2.5 text-right font-mono">{doc.totals.total_approved_qty}</td>
                <td className="px-3.5 py-2.5 text-right font-mono">{doc.totals.total_dispatched_qty}</td>
                <td className="px-3.5 py-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                  {doc.totals.total_received_qty}
                </td>
                <td className="px-3.5 py-2.5 text-right font-mono">
                  {formatInr(doc.totals.total_requested_value_paise)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        </div>
      </div>

      {/* Draft -> Requested */}
      {st === "draft" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-5 print:hidden">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Draft Transfer</h2>
            <p className="text-[12.5px] text-muted">
              Submit this draft transfer to request approval from the source warehouse or store manager.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void advanceStage("requested")}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-600 px-5 text-[13px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            <Send className="h-4 w-4" /> Submit Transfer Request
          </button>
        </div>
      ) : null}

      {/* Stage 1 -> 2: Warehouse Approval */}
      {st === "requested" ? (
        <form
          onSubmit={(e) => void advanceStage("approved", e)}
          className="space-y-4 rounded-2xl border border-line bg-surface p-5 print:hidden"
        >
          <h2 className="text-[15px] font-bold text-ink">Warehouse Action: Review Quotation &amp; Approve Stock</h2>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {doc.lines.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 p-3">
                <div>
                  <div className="text-[13px] font-semibold text-ink">{l.item_name}</div>
                  <div className="text-[11.5px] text-muted">
                    Requested: {l.requested_qty} · Source On-Hand: {l.warehouse_on_hand}
                  </div>
                </div>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={approvedQtyMap[l.id] ?? String(l.requested_qty)}
                  onChange={(e) => setApprovedQtyMap((p) => ({ ...p, [l.id]: e.target.value }))}
                  className="h-9 w-24 rounded-lg border border-line bg-surface px-2.5 font-mono text-[13px] text-ink outline-none focus:border-accent"
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" /> Approve Transfer Quantities
            </button>
          </div>
        </form>
      ) : null}

      {/* Stage 2 -> 3: Warehouse Picking */}
      {st === "approved" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-5 print:hidden">
          <div>
            <h2 className="text-[15px] font-bold text-ink">Warehouse Action: Pick Stock from Bins</h2>
            <p className="text-[12.5px] text-muted">
              Use the bin codes listed on the challan slip above to pick items for dispatch.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void advanceStage("picking")}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
          >
            <Package className="h-4 w-4" /> Mark Stock Picked
          </button>
        </div>
      ) : null}

      {/* Stage 3 -> 4: Warehouse Dispatch */}
      {st === "picking" ? (
        <form
          onSubmit={(e) => void advanceStage("in_transit", e)}
          className="space-y-4 rounded-2xl border border-line bg-surface p-5 print:hidden"
        >
          <div>
            <h2 className="text-[15px] font-bold text-ink">Warehouse Action: Dispatch Delivery to Store</h2>
            <p className="text-[12.5px] text-muted">
              Dispatching deducts stock from the source ledger. Assign a fleet vehicle or driver to track live GPS in Fleet Map.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-ink">
                Fleet Vehicle
                <select
                  value={fleetVehicleId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setFleetVehicleId(nextId);
                    const veh = fleetVehicles.find((v) => v.id === nextId);
                    if (veh) {
                      setVehicleNumber(veh.registration_number || veh.code || "");
                      if (veh.assigned_driver_id) {
                        setSelectedDriverId(veh.assigned_driver_id);
                        setDriverName(veh.assigned_driver_name || "");
                        setDriverPhone(veh.assigned_driver_phone || "");
                      }
                    }
                  }}
                  className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
                >
                  <option value="">
                    {fleetVehicles.length > 0 ? "Manual / External carrier..." : "No vehicles registered yet"}
                  </option>
                  {fleetVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {formatVehicleLabel(v)}
                      {v.assigned_driver_name ? ` — ${v.assigned_driver_name}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              {fleetVehicles.length === 0 ? (
                <Link
                  href="/fleet"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                >
                  Add vehicles in Fleet Management
                  <ExternalLink className="h-3 w-3" />
                </Link>
              ) : null}
            </div>

            <label className="block text-xs font-semibold text-ink">
              Driver Roster
              <select
                value={selectedDriverId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedDriverId(nextId);
                  const drv = drivers.find((d) => d.id === nextId);
                  if (drv) {
                    setDriverName(drv.name);
                    setDriverPhone(drv.phone || "");
                    if (!vehicleNumber && drv.vehicle_number) {
                      setVehicleNumber(drv.vehicle_number);
                    }
                  }
                }}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
              >
                <option value="">{drivers.length > 0 ? "Select driver (optional)..." : "No drivers found"}</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.phone ? ` · ${d.phone}` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <input
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
              placeholder="Vehicle # (KA-01-...)"
              className="h-10 rounded-xl border border-line bg-bg px-3 font-mono text-[13px] text-ink outline-none focus:border-accent"
            />
            <input
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              placeholder="Driver / Delivery Person"
              className="h-10 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
            />
            <input
              value={driverPhone}
              onChange={(e) => setDriverPhone(e.target.value)}
              placeholder="Driver Phone"
              className="h-10 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
            />
            <input
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              placeholder="Carrier Name (Optional)"
              className="h-10 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
            />
            <input
              value={routeName}
              onChange={(e) => setRouteName(e.target.value)}
              placeholder="Route / Trip Note"
              className="h-10 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
            />
          </div>

          {fleetVehicleId || selectedDriverId ? (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs dark:border-emerald-800/60 dark:bg-emerald-950/35">
              <input
                type="checkbox"
                checked={createFleetTrip}
                onChange={(e) => setCreateFleetTrip(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-emerald-600"
              />
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-200">
                  <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Create Tracked Fleet Trip (Live GPS &amp; Driver App)</span>
                </div>
                <p className="mt-0.5 text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                  Syncs this transfer directly to Fleet Live Map (/fleet) and the Driver App for real-time tracking.
                </p>
              </div>
            </label>
          ) : null}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
            >
              <Truck className="h-4 w-4" /> Dispatch to Destination
            </button>
          </div>
        </form>
      ) : null}

      {/* Stage 4 -> 5: Store Cross-Check & Confirm Receipt (both in_transit & partially_received) */}
      {canReceive ? (
        <form
          onSubmit={confirmStoreReceipt}
          className="space-y-4 rounded-2xl border border-emerald-200 bg-surface p-5 dark:border-emerald-800/60 print:hidden"
        >
          <div className="flex items-center gap-2 border-b border-line pb-3">
            <ClipboardCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-[15px] font-bold text-ink">
                {st === "partially_received"
                  ? "Receive Remaining Stock"
                  : "Destination Cross-Check & Stock Receipt"}
              </h2>
              <p className="text-[12px] text-muted">
                Cross-check delivered physical stock against Challan ({doc.document_number}). Only confirmed good units
                are added to destination inventory.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {doc.lines.map((l) => {
              const dispatched = Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? 0);
              const alreadyRec = Number(l.received_qty ?? 0);
              const alreadyDmg = Number(l.damaged_qty ?? 0);
              const remaining = Math.max(0, Number((dispatched - alreadyRec - alreadyDmg).toFixed(3)));
              const entry = recvMap[l.id] || {
                received_qty: String(remaining),
                damaged_qty: "0",
                discrepancy_reason: "",
              };

              return (
                <div
                  key={l.id}
                  className="grid items-center gap-2.5 rounded-xl border border-line bg-bg/50 p-3 sm:grid-cols-12"
                >
                  <div className="sm:col-span-4">
                    <div className="text-[13px] font-semibold text-ink">{l.item_name}</div>
                    <div className="text-[11.5px] text-muted tabular-nums">
                      Dispatched: <strong>{dispatched}</strong>
                      {alreadyRec > 0 ? ` · Rec: ${alreadyRec}` : ""}
                      {` · Left: ${remaining}`}
                    </div>
                  </div>
                  <label className="text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400 sm:col-span-2">
                    Good Received
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={entry.received_qty}
                      onChange={(e) =>
                        setRecvMap((p) => ({ ...p, [l.id]: { ...entry, received_qty: e.target.value } }))
                      }
                      className="mt-0.5 h-9 w-full rounded-lg border border-line bg-surface px-2 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="text-[11.5px] font-semibold text-rose-700 dark:text-rose-400 sm:col-span-2">
                    Damaged
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={entry.damaged_qty}
                      onChange={(e) =>
                        setRecvMap((p) => ({ ...p, [l.id]: { ...entry, damaged_qty: e.target.value } }))
                      }
                      className="mt-0.5 h-9 w-full rounded-lg border border-line bg-surface px-2 font-mono text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="text-[11.5px] font-semibold text-muted sm:col-span-4">
                    Cross-check Note
                    <input
                      value={entry.discrepancy_reason}
                      onChange={(e) =>
                        setRecvMap((p) => ({ ...p, [l.id]: { ...entry, discrepancy_reason: e.target.value } }))
                      }
                      placeholder="OK / Short / Torn pack"
                      className="mt-0.5 h-9 w-full rounded-lg border border-line bg-surface px-2 text-[12.5px] text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              );
            })}
          </div>

          <input
            value={varianceNotes}
            onChange={(e) => setVarianceNotes(e.target.value)}
            placeholder="Overall receipt / cross-check remarks..."
            className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-6 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" /> Confirm Cross-Check &amp; Add to Stock
            </button>
          </div>
        </form>
      ) : null}

      {/* Discrepancy Resolution Controls */}
      {hasOpenDiscrepancy ? (
        <form
          onSubmit={handleResolveDiscrepancy}
          className="space-y-4 rounded-2xl border border-rose-200 bg-rose-50/40 p-5 dark:border-rose-800/60 dark:bg-rose-950/20 print:hidden"
        >
          <div className="flex items-start gap-2.5 border-b border-rose-200/70 pb-3 dark:border-rose-900/50">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <h2 className="text-[15px] font-bold text-ink">Resolve Transfer Discrepancy</h2>
              <p className="text-[12px] text-muted">
                Received quantities differed from dispatched quantities. Choose how to reconcile the shortage in the
                stock ledger.
              </p>
              {doc.transfer.discrepancy_notes ? (
                <p className="mt-1 text-xs font-medium text-rose-700 dark:text-rose-300">
                  Recorded note: {doc.transfer.discrepancy_notes}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Resolution Action
              <select
                value={discrepancyResolution}
                onChange={(e) => setDiscrepancyResolution(e.target.value as DiscrepancyResolution)}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
              >
                <option value="restock_source">Restock unreceived units back to source</option>
                <option value="accept_short">Accept short receipt (close as-is)</option>
                <option value="write_off">Write off shortage as transit shrinkage</option>
                <option value="close">Close discrepancy without stock adjustment</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Reconciliation Notes
              <input
                value={discrepancyNotes}
                onChange={(e) => setDiscrepancyNotes(e.target.value)}
                placeholder="Audit reason or courier claim ref..."
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-5 text-[13px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" /> Resolve Discrepancy
            </button>
          </div>
        </form>
      ) : null}

      {/* NIC E-Way Bill Gradient Modal */}
      <Modal
        open={ewbOpen}
        onClose={() => {
          if (!savingEwb) setEwbOpen(false);
        }}
        title="NIC E-Way Bill & Transport Details"
        eyebrow="GST E-WAY BILL"
        description={`Save the 12-digit E-Way Bill number and transporter logistics for ${doc.document_number}.`}
        icon={<ShieldCheck size={16} />}
        headerBadge={formatInr(transferValuePaise)}
        tone="info"
        size="md"
      >
        <form onSubmit={(e) => void handleSaveEwb(e)} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              12-Digit E-Way Bill No.
              <input
                value={ewbNo}
                onChange={(e) => setEwbNo(e.target.value.replace(/\s+/g, "").slice(0, 40))}
                placeholder="e.g. 181000012345"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="text-xs font-semibold text-ink">
              <span className="mb-1 block">EWB Valid Until</span>
              <DatePicker
                value={ewbValidUntil}
                onChange={setEwbValidUntil}
                placeholder="Select validity date"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Transporter Name
              <input
                value={ewbTransporterName}
                onChange={(e) => setEwbTransporterName(e.target.value)}
                placeholder="e.g. VRL Logistics / Self Fleet"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Transporter GSTIN / ID
              <input
                value={ewbTransporterId}
                onChange={(e) => setEwbTransporterId(e.target.value.toUpperCase())}
                placeholder="15-char GSTIN (Optional)"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-ink">
              Mode
              <select
                value={ewbMode}
                onChange={(e) => setEwbMode(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              >
                <option value="road">Road (1)</option>
                <option value="rail">Rail (2)</option>
                <option value="air">Air (3)</option>
                <option value="ship">Ship (4)</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Vehicle No.
              <input
                value={ewbVehicleNo}
                onChange={(e) => setEwbVehicleNo(e.target.value.toUpperCase())}
                placeholder="KA01AB1234"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Distance (km)
              <input
                type="number"
                min="1"
                max="5000"
                value={ewbDistanceKm}
                onChange={(e) => setEwbDistanceKm(e.target.value)}
                placeholder="e.g. 45"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            <a
              href={`/api/v1/transfers/${encodeURIComponent(id)}/eway-bill.json`}
              download
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
            >
              <Download size={13} /> Download NIC JSON
            </a>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingEwb}
                onClick={() => setEwbOpen(false)}
                className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEwb}
                className="cursor-pointer rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              >
                {savingEwb ? "Saving..." : "Save E-Way Bill"}
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}

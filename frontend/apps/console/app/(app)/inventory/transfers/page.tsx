"use client";

import {
  HeaderKpiChips,
  Modal,
  PageHeader,
  PaginationBar,
  StatusBadge,
  StatusStrip,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  ArrowLeftRight,
  Ban,
  Check,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  LayoutGrid,
  List,
  PackageCheck,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Truck,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IconActionButton } from "@/components/procurement/icon-action-button";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { useRealtimeTopic } from "../../../lib/use-realtime-sse";
import { OrgCentralSupplyCard } from "./org-central-supply-card";

interface LocationRow {
  id: string;
  name: string;
  code?: string;
  location_role: "store" | "warehouse";
  auto_approve_transfers?: boolean;
  linked_stores?: { id: string; name: string }[];
}

interface FleetVehicleOption {
  id: string;
  code?: string | null;
  registration_number?: string | null;
  name?: string | null;
  vehicle_type?: string | null;
  status?: string | null;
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

interface TransferLine {
  id: string;
  store_item_id: string;
  sku?: string;
  item_name?: string;
  qty: number;
  requested_qty?: number;
  approved_qty?: number;
  dispatched_qty?: number;
  received_qty?: number;
  damaged_qty?: number;
  batch_number?: string | null;
  manufacturing_date?: string | null;
  expiry_date?: string | null;
}

interface TransferRow {
  id: string;
  transfer_number?: string;
  from_store_id: string;
  from_store_name?: string;
  to_store_id: string;
  to_store_name?: string;
  status: string;
  transfer_type?: string;
  fleet_vehicle_id?: string | null;
  fleet_trip_id?: string | null;
  driver_id?: string | null;
  vehicle_number?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  carrier_name?: string | null;
  route_name?: string | null;
  discrepancy_status?: string | null;
  eway_bill_no?: string | null;
  total_value_paise?: number | null;
  notes?: string | null;
  created_at: string;
  lines?: TransferLine[];
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

const STATUS_TABS = [
  { id: "all", label: "All" },
  { id: "draft", label: "Draft" },
  { id: "requested", label: "Requested" },
  { id: "approved", label: "Approved" },
  { id: "picking", label: "Picking" },
  { id: "in_transit", label: "In Transit" },
  { id: "partially_received", label: "Partial" },
  { id: "discrepancy_open", label: "Discrepancy" },
  { id: "received", label: "Received" },
  { id: "closed", label: "Closed" },
  { id: "cancelled", label: "Cancelled / Rejected" },
];

const CANCELLABLE_STATUSES = new Set([
  "draft",
  "requested",
  "approved",
  "picking",
  "in_transit",
  "partially_received",
]);

const TRANSFER_TYPE_LABELS: Record<string, string> = {
  replenishment: "Warehouse → Store Restock",
  inter_store: "Branch-to-Branch Transfer",
  reverse_return: "Return to Warehouse",
  emergency: "Urgent Stock Transfer",
};

function formatVehicleOptionLabel(v: FleetVehicleOption): string {
  const plate = (v.registration_number || v.code || "Vehicle").trim();
  const title = (v.name || "").trim();
  const vType = (v.vehicle_type || "").replace(/_/g, " ").trim();
  const base = title && title.toLowerCase() !== plate.toLowerCase() ? `${plate} · ${title}` : plate;
  return vType ? `${base} (${vType})` : base;
}

const TRANSFERS_PER_PAGE = 50;

export default function InterBranchTransfersPage() {
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [page, setPage] = useState(1);
  const [totalTransfers, setTotalTransfers] = useState(0);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [destinationLocations, setDestinationLocations] = useState<LocationRow[]>([]);
  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicleOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "card">("list");

  // Dispatch & Fleet Assignment Modal state
  const [dispatchTarget, setDispatchTarget] = useState<TransferRow | null>(null);
  const [dispVehicleId, setDispVehicleId] = useState("");
  const [dispDriverId, setDispDriverId] = useState("");
  const [dispVehicleNo, setDispVehicleNo] = useState("");
  const [dispDriverName, setDispDriverName] = useState("");
  const [dispDriverPhone, setDispDriverPhone] = useState("");
  const [dispCarrierName, setDispCarrierName] = useState("");
  const [dispRouteName, setDispRouteName] = useState("");
  const [dispCreateFleetTrip, setDispCreateFleetTrip] = useState(true);

  // Receive modal state
  const [receiveTarget, setReceiveTarget] = useState<TransferRow | null>(null);
  const [receiveLines, setReceiveLines] = useState<TransferLine[]>([]);
  const [receiveLoadingLines, setReceiveLoadingLines] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, { received: string; damaged: string }>>({});
  const [receiveClientUuid, setReceiveClientUuid] = useState<string>("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const receiveReqRef = useRef(0);
  const pageRef = useRef(page);
  pageRef.current = page;

  const loadAll = useCallback(async (targetPage = pageRef.current) => {
    setLoading(true);
    try {
      const [trRes, stRes, destRes, fleetRes, fleetDrvRes, delDrvRes] = await Promise.all([
        fetch(`/api/v1/transfers?page=${targetPage}&per_page=${TRANSFERS_PER_PAGE}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).then((r) => (r.ok ? r.json() : null)),
        fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
          r.ok ? r.json() : null,
        ),
        fetch("/api/v1/transfer-destinations", {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/v1/fleet/vehicles", {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/v1/fleet/drivers", {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/v1/delivery/drivers", {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      const trList = trRes?.data?.transfers ?? trRes?.data ?? [];
      const rows = Array.isArray(trList) ? trList : [];
      setTransfers(rows);
      const apiTotal =
        trRes?.meta?.total ??
        trRes?.meta?.pagination?.total ??
        trRes?.data?.total;
      setTotalTransfers(typeof apiTotal === "number" ? apiTotal : rows.length);

      const mapLoc = (s: any): LocationRow => ({
        id: String(s.id),
        name: String(s.name ?? "Location"),
        code: s.code ?? undefined,
        location_role: s.location_role === "warehouse" || s.location_role === "dark_store" ? "warehouse" : "store",
        auto_approve_transfers: Boolean(s.auto_approve_transfers),
        linked_stores: s.linked_stores ?? [],
      });

      const rawSources = stRes?.data?.stores ?? stRes?.data ?? [];
      const locList: LocationRow[] = Array.isArray(rawSources) ? rawSources.map(mapLoc) : [];
      setLocations(locList);

      const rawDests =
        destRes?.data?.destinations ??
        destRes?.data?.stores ??
        destRes?.data?.locations ??
        destRes?.data ??
        null;
      const destList: LocationRow[] =
        Array.isArray(rawDests) && rawDests.length > 0 ? rawDests.map(mapLoc) : locList;
      setDestinationLocations(destList);

      const rawVehicles = fleetRes?.data?.vehicles ?? fleetRes?.data ?? [];
      setFleetVehicles(Array.isArray(rawVehicles) ? rawVehicles : []);

      // Merge driver rosters from /fleet/drivers and /delivery/drivers
      const drvMap = new Map<string, DriverOption>();
      const fleetDrvs = Array.isArray(fleetDrvRes?.data?.drivers)
        ? fleetDrvRes.data.drivers
        : Array.isArray(fleetDrvRes?.data)
          ? fleetDrvRes.data
          : [];
      for (const d of fleetDrvs) {
        const id = String(d?.driver_id ?? d?.id ?? "");
        if (!id) continue;
        drvMap.set(id, {
          id,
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
        const id = String(d?.id ?? d?.driver_id ?? "");
        if (!id || drvMap.has(id)) continue;
        drvMap.set(id, {
          id,
          name: String(d?.name ?? d?.display_name ?? "Driver"),
          phone: d?.phone ? String(d.phone) : null,
          vehicle_number: d?.vehicle_number ? String(d.vehicle_number) : null,
        });
      }
      setDrivers(Array.from(drvMap.values()).sort((a, b) => a.name.localeCompare(b.name)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(1);
  }, [loadAll]);

  // Live SSE refresh when any transfer changes stage, dispatches, or is received
  useRealtimeTopic(
    ["transfer.updated"],
    () => {
      void loadAll(pageRef.current);
    },
    { debounceMs: 400 },
  );

  const effectiveDestinations = useMemo(
    () => (destinationLocations.length > 0 ? destinationLocations : locations),
    [destinationLocations, locations],
  );

  const locationMap = useMemo(() => {
    const m = new Map<string, LocationRow>();
    effectiveDestinations.forEach((l) => m.set(l.id, l));
    locations.forEach((l) => m.set(l.id, l));
    return m;
  }, [locations, effectiveDestinations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusTab !== "all") {
        if (statusTab === "cancelled") {
          if (!["cancelled", "rejected"].includes(t.status)) return false;
        } else if (statusTab === "discrepancy_open") {
          if (t.status !== "discrepancy_open" && t.discrepancy_status !== "open") return false;
        } else if (t.status !== statusTab) {
          return false;
        }
      }
      if (!q) return true;
      const fromName = (t.from_store_name || locationMap.get(t.from_store_id)?.name || "").toLowerCase();
      const toName = (t.to_store_name || locationMap.get(t.to_store_id)?.name || "").toLowerCase();
      return (
        (t.transfer_number || "").toLowerCase().includes(q) ||
        fromName.includes(q) ||
        toName.includes(q) ||
        (t.vehicle_number || "").toLowerCase().includes(q) ||
        (t.driver_name || "").toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q)
      );
    });
  }, [transfers, statusTab, search, locationMap]);

  const tabCounts = useMemo(() => {
    const map: Record<string, number> = {
      all: transfers.length,
      draft: 0,
      requested: 0,
      approved: 0,
      picking: 0,
      in_transit: 0,
      partially_received: 0,
      discrepancy_open: 0,
      received: 0,
      closed: 0,
      cancelled: 0,
    };
    for (const t of transfers) {
      if (t.status === "cancelled" || t.status === "rejected") {
        map.cancelled++;
      } else if (map[t.status] !== undefined) {
        map[t.status]++;
      }
      if (t.discrepancy_status === "open" && t.status !== "discrepancy_open") {
        map.discrepancy_open++;
      }
    }
    return map;
  }, [transfers]);

  const counts = useMemo(() => {
    return {
      total: transfers.length,
      pending: transfers.filter((t) => ["draft", "requested"].includes(t.status)).length,
      inTransit: transfers.filter((t) => t.status === "in_transit").length,
      completed: transfers.filter((t) => ["received", "closed"].includes(t.status)).length,
    };
  }, [transfers]);

  function openDispatchModal(t: TransferRow) {
    setDispatchTarget(t);
    setDispVehicleId(t.fleet_vehicle_id || "");
    setDispDriverId(t.driver_id || "");
    setDispVehicleNo(t.vehicle_number || "");
    setDispDriverName(t.driver_name || "");
    setDispDriverPhone(t.driver_phone || "");
    setDispCarrierName(t.carrier_name || "");
    setDispRouteName(t.route_name || "");
    setDispCreateFleetTrip(Boolean(t.fleet_vehicle_id || t.driver_id || fleetVehicles.length > 0 || drivers.length > 0));
  }

  function handleDispatchVehicleSelect(vehId: string) {
    setDispVehicleId(vehId);
    const veh = fleetVehicles.find((v) => v.id === vehId);
    if (veh) {
      setDispVehicleNo(veh.registration_number || veh.code || "");
      if (veh.assigned_driver_id) {
        setDispDriverId(veh.assigned_driver_id);
        setDispDriverName(veh.assigned_driver_name || "");
        setDispDriverPhone(veh.assigned_driver_phone || "");
      }
    }
  }

  function handleDispatchDriverSelect(drvId: string) {
    setDispDriverId(drvId);
    const drv = drivers.find((d) => d.id === drvId);
    if (drv) {
      setDispDriverName(drv.name);
      setDispDriverPhone(drv.phone || "");
      if (!dispVehicleNo && drv.vehicle_number) {
        setDispVehicleNo(drv.vehicle_number);
      }
    }
  }

  async function handleConfirmDispatch(e: FormEvent) {
    e.preventDefault();
    if (!dispatchTarget) return;
    const ok = await advanceStage(dispatchTarget, "in_transit", {
      fleet_vehicle_id: dispVehicleId || null,
      driver_id: dispDriverId || null,
      vehicle_number: dispVehicleNo.trim() || null,
      driver_name: dispDriverName.trim() || null,
      driver_phone: dispDriverPhone.trim() || null,
      carrier_name: dispCarrierName.trim() || null,
      route_name: dispRouteName.trim() || null,
      create_fleet_trip: Boolean(dispVehicleId || dispDriverId) ? dispCreateFleetTrip : false,
    });
    if (ok) {
      setDispatchTarget(null);
    }
  }

  async function advanceStage(
    transfer: TransferRow,
    stage: string,
    extra: Record<string, unknown> = {},
  ): Promise<boolean> {
    if (busyId) return false;
    setBusyId(transfer.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${transfer.from_store_id}/transfers/${transfer.id}/stage`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ stage, ...extra }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        notify.success(`Transfer moved to ${stage.replace(/_/g, " ")}.`);
        setReceiveTarget(null);
        await loadAll(page);
        return true;
      }
      notify.error(body?.error?.message ?? body?.message ?? "Could not update transfer stage.");
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function submitReceive(transfer: TransferRow) {
    if (busyId || receiveLines.length === 0) return;
    const totalEntered = receiveLines.reduce(
      (sum, l) =>
        sum +
        Math.max(0, Number(receiveQtys[l.id]?.received ?? 0)) +
        Math.max(0, Number(receiveQtys[l.id]?.damaged ?? 0)),
      0,
    );
    if (totalEntered <= 0) {
      notify.error("Enter a received or damaged quantity greater than 0.");
      return;
    }

    setBusyId(transfer.id);
    try {
      const res = await fetch(`/api/v1/stores/${transfer.to_store_id}/transfers/${transfer.id}/receive`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          client_uuid:
            receiveClientUuid ||
            (typeof crypto !== "undefined" && crypto.randomUUID
              ? crypto.randomUUID()
              : `${transfer.id}-${Date.now()}`),
          lines: receiveLines.map((l) => ({
            line_id: l.id,
            received_qty: Math.max(0, Number(receiveQtys[l.id]?.received ?? 0)),
            damaged_qty: Math.max(0, Number(receiveQtys[l.id]?.damaged ?? 0)),
          })),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        notify.success(
          `Transfer ${transfer.transfer_number || transfer.id.slice(0, 8)} receipt posted to destination stock.`,
        );
        setReceiveTarget(null);
        setReceiveLines([]);
        await loadAll(page);
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not post transfer receipt.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function cancelTransfer(transfer: TransferRow) {
    if (busyId) return;
    const ref = transfer.transfer_number || transfer.id.slice(0, 8).toUpperCase();
    const isDispatched = transfer.status === "in_transit" || transfer.status === "partially_received";
    const confirmed = await confirmAction({
      title: isDispatched ? "Cancel transfer & return stock?" : "Cancel stock transfer?",
      message: isDispatched
        ? `Cancel transfer ${ref} and return unreceived stock back to the source location?`
        : `Cancel transfer ${ref}? This action cannot be undone.`,
      confirmLabel: isDispatched ? "Cancel & Return" : "Cancel Transfer",
      tone: "danger",
    });
    if (!confirmed) return;
    setBusyId(transfer.id);
    try {
      const res = await fetch(`/api/v1/stores/${transfer.from_store_id}/transfers/${transfer.id}/cancel`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          reason: isDispatched
            ? "Cancelled by operator; returning stock to source location"
            : "Cancelled by operator",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        notify.success(
          isDispatched
            ? `Transfer ${ref} cancelled and stock restored to source.`
            : `Transfer ${ref} cancelled.`,
        );
        await loadAll(page);
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not cancel transfer.");
      }
    } finally {
      setBusyId(null);
    }
  }

  function seedReceiveQuantities(lines: TransferLine[]) {
    const initial: Record<string, { received: string; damaged: string }> = {};
    lines.forEach((l) => {
      const dispatched = Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? l.qty ?? 0);
      const alreadyReceived = Number(l.received_qty ?? 0);
      const alreadyDamaged = Number(l.damaged_qty ?? 0);
      const remaining = Math.max(0, Number((dispatched - alreadyReceived - alreadyDamaged).toFixed(3)));
      initial[l.id] = {
        received: String(remaining),
        damaged: "0",
      };
    });
    setReceiveQtys(initial);
  }

  async function openReceiveModal(t: TransferRow) {
    const reqId = ++receiveReqRef.current;
    setReceiveClientUuid(
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `rcv-${t.id}-${Date.now()}`,
    );
    setReceiveTarget(t);

    if (Array.isArray(t.lines) && t.lines.length > 0) {
      setReceiveLines(t.lines);
      seedReceiveQuantities(t.lines);
      setReceiveLoadingLines(false);
      return;
    }

    setReceiveLines([]);
    setReceiveQtys({});
    setReceiveLoadingLines(true);
    try {
      const res = await fetch(`/api/v1/transfers/${encodeURIComponent(t.id)}/document`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (receiveReqRef.current !== reqId) return;
      const json = await res.json().catch(() => null);
      if (receiveReqRef.current !== reqId) return;
      const docLines: TransferLine[] = Array.isArray(json?.data?.lines)
        ? json.data.lines.map((l: any) => ({
            id: String(l.id),
            store_item_id: String(l.store_item_id),
            sku: l.sku ?? undefined,
            item_name: l.item_name ?? l.sku ?? "Item",
            qty: Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? 0),
            requested_qty: l.requested_qty != null ? Number(l.requested_qty) : undefined,
            approved_qty: l.approved_qty != null ? Number(l.approved_qty) : undefined,
            dispatched_qty: l.dispatched_qty != null ? Number(l.dispatched_qty) : undefined,
            received_qty: l.received_qty != null ? Number(l.received_qty) : 0,
            damaged_qty: l.damaged_qty != null ? Number(l.damaged_qty) : 0,
          }))
        : [];
      setReceiveLines(docLines);
      seedReceiveQuantities(docLines);
      if (docLines.length === 0) {
        notify.error("Could not load line items for this transfer.");
      }
    } catch {
      if (receiveReqRef.current === reqId) {
        notify.error("Network error while loading transfer line items.");
      }
    } finally {
      if (receiveReqRef.current === reqId) {
        setReceiveLoadingLines(false);
      }
    }
  }

  function renderTransferActions(t: TransferRow) {
    const isBusy = busyId === t.id;
    const canCancel = CANCELLABLE_STATUSES.has(t.status);
    const isDispatched = t.status === "in_transit" || t.status === "partially_received";

    return (
      <div className="inline-flex items-center justify-end gap-1.5">
        {t.status === "draft" ? (
          <IconActionButton
            label="Submit Draft"
            tone="amber"
            disabled={isBusy}
            icon={<Send className="h-3.5 w-3.5" />}
            onClick={() => void advanceStage(t, "requested")}
          />
        ) : null}

        {t.status === "requested" ? (
          <IconActionButton
            label="Approve Transfer"
            tone="emerald"
            disabled={isBusy}
            icon={<Check className="h-3.5 w-3.5" />}
            onClick={() => void advanceStage(t, "approved")}
          />
        ) : null}

        {t.status === "approved" ? (
          <IconActionButton
            label="Start Picking"
            tone="indigo"
            disabled={isBusy}
            icon={<PackageCheck className="h-3.5 w-3.5" />}
            onClick={() => void advanceStage(t, "picking")}
          />
        ) : null}

        {t.status === "picking" ? (
          <IconActionButton
            label="Dispatch Transfer"
            tone="accent"
            disabled={isBusy}
            icon={<Truck className="h-3.5 w-3.5" />}
            onClick={() => openDispatchModal(t)}
          />
        ) : null}

        {isDispatched ? (
          <IconActionButton
            label={t.status === "partially_received" ? "Receive Remaining" : "Verify & Receive"}
            tone="emerald"
            disabled={isBusy}
            icon={<Download className="h-3.5 w-3.5" />}
            onClick={() => void openReceiveModal(t)}
          />
        ) : null}

        {canCancel ? (
          <IconActionButton
            label={isDispatched ? "Cancel & Return Stock" : "Cancel Transfer"}
            tone="rose"
            disabled={isBusy}
            icon={<Ban className="h-3.5 w-3.5" />}
            onClick={() => void cancelTransfer(t)}
          />
        ) : null}

        <IconActionButton
          label="View / Challan"
          tone="sky"
          href={`/warehouse/transfers/${t.id}`}
          icon={<Eye className="h-3.5 w-3.5" />}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Stock Transfer"
        description="Move stock between warehouses and retail stores with approval controls, live fleet tracking, partial receipt verification, and printable challans."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="transfers" />
            <button
              type="button"
              onClick={() => void loadAll(page)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
            <Link
              href="/inventory/transfers/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
            >
              <Plus size={14} />
              New Transfer
            </Link>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "total transfers", value: counts.total, icon: <ArrowLeftRight size={13} /> },
          {
            label: "awaiting approval",
            value: counts.pending,
            tone: counts.pending > 0 ? "warn" : "neutral",
            icon: <ClipboardList size={13} />,
          },
          {
            label: "in transit",
            value: counts.inTransit,
            tone: counts.inTransit > 0 ? "info" : "neutral",
            icon: <Truck size={13} />,
          },
          { label: "received / closed", value: counts.completed, tone: "ok", icon: <PackageCheck size={13} /> },
        ]}
      />

      <OrgCentralSupplyCard onChanged={() => void loadAll(page)} />

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_TABS.map((tab) => {
            const cnt = tabCounts[tab.id] ?? 0;
            const active = statusTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                  active ? "bg-accent text-accent-ink" : "bg-bg text-ink-2 hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                {cnt > 0 ? (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      active
                        ? "bg-white/20 text-accent-ink"
                        : tab.id === "discrepancy_open"
                          ? "bg-danger-soft text-danger"
                          : "bg-surface-muted text-ink-2"
                    }`}
                  >
                    {cnt}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search TR#, warehouse, store..."
              className="h-9 w-56 rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <div className="inline-flex rounded-xl border border-line bg-bg p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="List view"
              className={`rounded-lg p-1.5 cursor-pointer ${viewMode === "list" ? "bg-surface text-ink shadow-2xs" : "text-muted"}`}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("card")}
              aria-label="Card view"
              className={`rounded-lg p-1.5 cursor-pointer ${viewMode === "card" ? "bg-surface text-ink shadow-2xs" : "text-muted"}`}
            >
              <LayoutGrid size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Transfers List or Card View */}
      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-sm text-muted">
          Loading transfers...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <ArrowLeftRight className="mx-auto h-9 w-9 text-muted opacity-50" />
          <h3 className="mt-3 text-sm font-semibold text-ink">No inter-branch transfers found</h3>
          <p className="mt-1 text-xs text-muted">
            Create a transfer to move verified warehouse stock into your retail store for POS sales.
          </p>
          <Link
            href="/inventory/transfers/new"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink cursor-pointer"
          >
            <Plus size={14} /> New Transfer
          </Link>
        </div>
      ) : viewMode === "list" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/40 text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3.5 font-semibold">Transfer #</th>
                  <th className="px-4 py-3.5 font-semibold">Route &amp; Transport</th>
                  <th className="px-4 py-3.5 font-semibold">Progress</th>
                  <th className="px-4 py-3.5 font-semibold">Status</th>
                  <th className="px-5 py-3.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((t) => {
                  const fromName = t.from_store_name || locationMap.get(t.from_store_id)?.name || "Source";
                  const toName = t.to_store_name || locationMap.get(t.to_store_id)?.name || "Destination";
                  const createdDate = new Date(t.created_at);
                  const diffDays = Math.max(0, Math.floor((Date.now() - createdDate.getTime()) / 86400000));
                  const ageLabel = diffDays === 0 ? "Today" : diffDays === 1 ? "1 day ago" : `${diffDays} days ago`;

                  const stepInfo: { filled: number; label: string; tone: string } = (() => {
                    switch (t.status) {
                      case "draft":
                        return { filled: 1, label: "Draft · not submitted", tone: "bg-slate-400" };
                      case "requested":
                        return { filled: 1, label: "Waiting for approval", tone: "bg-accent" };
                      case "approved":
                        return { filled: 2, label: "Approved · ready to pick", tone: "bg-accent" };
                      case "picking":
                        return { filled: 2, label: "Picking in warehouse · ready to dispatch", tone: "bg-indigo-500" };
                      case "in_transit":
                        return { filled: 3, label: "In transit to destination", tone: "bg-sky-500" };
                      case "partially_received":
                        return { filled: 3, label: "Partially received", tone: "bg-amber-500" };
                      case "discrepancy_open":
                        return { filled: 3, label: "Discrepancy open · needs resolution", tone: "bg-rose-500" };
                      case "received":
                      case "closed":
                        return { filled: 4, label: "Completed & verified", tone: "bg-emerald-500" };
                      case "rejected":
                      case "cancelled":
                        return {
                          filled: 1,
                          label: t.status === "rejected" ? "Rejected" : "Cancelled",
                          tone: "bg-rose-500",
                        };
                      default:
                        return { filled: 1, label: t.status.replace(/_/g, " "), tone: "bg-accent" };
                    }
                  })();

                  return (
                    <tr key={t.id} className="transition-colors hover:bg-surface-muted/35">
                      <td className="px-5 py-4">
                        <Link
                          href={`/warehouse/transfers/${t.id}`}
                          className="text-[13.5px] font-semibold text-ink hover:text-accent hover:underline"
                        >
                          {t.transfer_number || t.id.slice(0, 8).toUpperCase()}
                        </Link>
                        <div className="mt-0.5 text-[11.5px] text-muted">
                          {createdDate.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-amber-700 dark:text-amber-400">{ageLabel}</span>
                          {t.fleet_trip_id ? (
                            <Link
                              href="/fleet"
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              <Radio className="h-2.5 w-2.5 animate-pulse" />
                              Live Track
                            </Link>
                          ) : null}
                          {t.eway_bill_no ? (
                            <span className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              EWB {t.eway_bill_no}
                            </span>
                          ) : Number(t.total_value_paise ?? 0) >= 5000000 ? (
                            <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                              E-Way Bill Required
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[12px] font-semibold text-ink">
                            {fromName}
                          </span>
                          <span className="font-semibold text-accent">→</span>
                          <span className="inline-flex items-center rounded-md bg-accent-soft px-2.5 py-0.5 text-[12px] font-semibold text-accent-strong">
                            {toName}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                          <span>
                            {TRANSFER_TYPE_LABELS[t.transfer_type || "replenishment"] ||
                              (t.transfer_type || "replenishment").replace(/_/g, " ")}
                          </span>
                          {t.vehicle_number ? (
                            <span className="inline-flex items-center gap-1 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                              <Truck className="h-3 w-3 text-accent" />
                              {t.vehicle_number}
                            </span>
                          ) : null}
                          {t.driver_name ? (
                            <span className="inline-flex items-center gap-1 rounded bg-surface-muted px-1.5 py-0.5 text-[10.5px] font-medium text-ink">
                              <User className="h-3 w-3 text-muted" />
                              {t.driver_name}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="min-w-[190px] px-4 py-4">
                        <div className="flex items-center gap-1.5">
                          {[1, 2, 3, 4].map((step) => (
                            <span
                              key={step}
                              className={`h-1.5 flex-1 rounded-full ${
                                step <= stepInfo.filled ? stepInfo.tone : "bg-surface-muted"
                              }`}
                            />
                          ))}
                        </div>
                        <div className="mt-1.5 text-[11.5px] text-muted">{stepInfo.label}</div>
                      </td>

                      <td className="px-4 py-4">
                        <StatusBadge status={t.status} pulse={t.status === "in_transit"} />
                      </td>

                      <td className="px-5 py-4 text-right">{renderTransferActions(t)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line bg-surface-muted/20 px-5 py-3 text-[12px] text-muted">
            Showing {filtered.length} of {transfers.length} transfer{transfers.length === 1 ? "" : "s"}
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((t) => {
            const fromName = t.from_store_name || locationMap.get(t.from_store_id)?.name || "Source";
            const toName = t.to_store_name || locationMap.get(t.to_store_id)?.name || "Destination";
            return (
              <div
                key={t.id}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface"
              >
                <StatusStrip status={t.status} animated={t.status === "in_transit"} />
                <div className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/warehouse/transfers/${t.id}`}
                          className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                        >
                          {t.transfer_number || t.id.slice(0, 8).toUpperCase()}
                        </Link>
                        {t.fleet_trip_id ? (
                          <Link
                            href="/fleet"
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                          >
                            <Radio className="h-2.5 w-2.5 animate-pulse" />
                            Live Track
                          </Link>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-muted">
                        {TRANSFER_TYPE_LABELS[t.transfer_type || "replenishment"] ||
                          (t.transfer_type || "replenishment").replace(/_/g, " ")}
                      </div>
                    </div>
                    <StatusBadge status={t.status} pulse={t.status === "in_transit"} />
                  </div>

                  <div className="rounded-xl border border-line bg-bg p-2.5 text-xs">
                    <div className="font-medium text-ink">{fromName}</div>
                    <div className="my-0.5 text-[11px] text-muted">↓ transferring to</div>
                    <div className="font-medium text-ink">{toName}</div>
                    {t.vehicle_number || t.driver_name ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-[11px] text-muted">
                        {t.vehicle_number ? (
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-ink">
                            <Truck className="h-3 w-3 text-accent" />
                            {t.vehicle_number}
                          </span>
                        ) : null}
                        {t.driver_name ? (
                          <span className="inline-flex items-center gap-1 text-ink">
                            <User className="h-3 w-3 text-muted" />
                            {t.driver_name}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                    <span className="text-[11px] text-muted">
                      {new Date(t.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                    </span>
                    {renderTransferActions(t)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && totalTransfers > TRANSFERS_PER_PAGE ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-2">
          <PaginationBar
            page={page}
            perPage={TRANSFERS_PER_PAGE}
            total={totalTransfers}
            onPageChange={(nextPage) => {
              setPage(nextPage);
              void loadAll(nextPage);
            }}
          />
        </div>
      ) : null}

      {/* Dispatch & Fleet Assignment Modal */}
      <Modal
        open={Boolean(dispatchTarget)}
        onClose={() => {
          if (!busyId) setDispatchTarget(null);
        }}
        title={
          dispatchTarget
            ? `Dispatch ${dispatchTarget.transfer_number || dispatchTarget.id.slice(0, 8).toUpperCase()}`
            : "Dispatch Transfer"
        }
        eyebrow="WAREHOUSE DISPATCH & FLEET"
        description="Confirm transport, assign a fleet vehicle or driver, and optionally start a live GPS tracked Fleet Trip."
        icon={<Truck size={16} />}
        tone="brand"
        size="md"
      >
        {dispatchTarget ? (
          <form onSubmit={(e) => void handleConfirmDispatch(e)} className="space-y-4">
            <div className="rounded-xl border border-line bg-bg/70 px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-ink">
                {dispatchTarget.from_store_name || locationMap.get(dispatchTarget.from_store_id)?.name || "Source"}
              </span>
              <span className="mx-2 font-bold text-accent">→</span>
              <span className="font-semibold text-ink">
                {dispatchTarget.to_store_name || locationMap.get(dispatchTarget.to_store_id)?.name || "Destination"}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Fleet Vehicle
                  <select
                    value={dispVehicleId}
                    onChange={(e) => handleDispatchVehicleSelect(e.target.value)}
                    className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">
                      {fleetVehicles.length > 0 ? "Manual / No fleet vehicle" : "No vehicles registered"}
                    </option>
                    {fleetVehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatVehicleOptionLabel(v)}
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
                    Register vehicles in Fleet
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                ) : null}
              </div>

              <label className="block text-xs font-semibold text-ink">
                Driver
                <select
                  value={dispDriverId}
                  onChange={(e) => handleDispatchDriverSelect(e.target.value)}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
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

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Vehicle #
                <input
                  value={dispVehicleNo}
                  onChange={(e) => setDispVehicleNo(e.target.value.toUpperCase())}
                  placeholder="e.g. KA-01-AB-1234"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Driver Name
                <input
                  value={dispDriverName}
                  onChange={(e) => setDispDriverName(e.target.value)}
                  placeholder="Driver / courier name"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Driver Phone
                <input
                  value={dispDriverPhone}
                  onChange={(e) => setDispDriverPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Carrier / Route
                <input
                  value={dispRouteName}
                  onChange={(e) => setDispRouteName(e.target.value)}
                  placeholder="Route name or trip label"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <label className="block text-xs font-semibold text-ink">
              Carrier / Transporter Name (Optional)
              <input
                value={dispCarrierName}
                onChange={(e) => setDispCarrierName(e.target.value)}
                placeholder="e.g. In-House Fleet, VRL, Porter"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>

            {dispVehicleId || dispDriverId ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-800/60 dark:bg-emerald-950/35">
                <input
                  type="checkbox"
                  checked={dispCreateFleetTrip}
                  onChange={(e) => setDispCreateFleetTrip(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-emerald-600"
                />
                <div className="text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-200">
                    <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Track Live via Fleet Trip</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                    Creates a live GPS trip in Fleet Map and dispatches stops to the Driver App.
                  </p>
                </div>
              </label>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setDispatchTarget(null)}
                className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(busyId)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
              >
                <Truck className="h-3.5 w-3.5" />
                {busyId === dispatchTarget.id ? "Dispatching..." : "Confirm Dispatch"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* Verify & Receive Modal */}
      {receiveTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setReceiveTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Verify and receive ${receiveTarget.transfer_number || receiveTarget.id}`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-ink">
                  Verify &amp; Receive {receiveTarget.transfer_number || receiveTarget.id.slice(0, 8)}
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Confirm physical quantities received at destination. Verified stock becomes immediately sellable.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close receive modal"
                onClick={() => setReceiveTarget(null)}
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            {receiveLoadingLines ? (
              <div className="space-y-2 py-4">
                {[1, 2].map((n) => (
                  <div key={n} className="h-14 animate-pulse rounded-xl bg-surface-muted/70" />
                ))}
              </div>
            ) : receiveLines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg p-6 text-center text-xs text-muted">
                No transfer items found. Open the full transfer challan page to inspect details.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
                    Items ({receiveLines.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => seedReceiveQuantities(receiveLines)}
                    className="cursor-pointer rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/15"
                  >
                    Fill remaining
                  </button>
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {receiveLines.map((l) => {
                    const dispatched = Number(l.dispatched_qty ?? l.approved_qty ?? l.requested_qty ?? l.qty ?? 0);
                    const alreadyRec = Number(l.received_qty ?? 0);
                    const alreadyDmg = Number(l.damaged_qty ?? 0);
                    const remaining = Math.max(0, Number((dispatched - alreadyRec - alreadyDmg).toFixed(3)));

                    return (
                      <div
                        key={l.id}
                        className="grid grid-cols-[1fr_92px_92px] items-center gap-2 rounded-xl border border-line bg-bg p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ink">
                            {l.item_name || l.sku || l.store_item_id}
                          </div>
                          <div className="text-[11px] text-muted tabular-nums">
                            Dispatched: {dispatched}
                            {alreadyRec > 0 ? ` · Rec: ${alreadyRec}` : ""}
                            {` · Left: ${remaining}`}
                          </div>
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
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  Exp: {String(l.expiry_date).slice(0, 10)}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                        <label className="text-[10px] font-medium text-muted">
                          Received
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={receiveQtys[l.id]?.received ?? "0"}
                            onChange={(e) =>
                              setReceiveQtys((prev) => ({
                                ...prev,
                                [l.id]: { ...(prev[l.id] ?? { damaged: "0" }), received: e.target.value },
                              }))
                            }
                            className="mt-0.5 h-8 w-full rounded-lg border border-line bg-surface px-2 text-xs font-semibold tabular-nums text-ink outline-none focus:border-accent"
                          />
                        </label>
                        <label className="text-[10px] font-medium text-muted">
                          Damaged
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={receiveQtys[l.id]?.damaged ?? "0"}
                            onChange={(e) =>
                              setReceiveQtys((prev) => ({
                                ...prev,
                                [l.id]: { ...(prev[l.id] ?? { received: "0" }), damaged: e.target.value },
                              }))
                            }
                            className="mt-0.5 h-8 w-full rounded-lg border border-line bg-surface px-2 text-xs font-semibold tabular-nums text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="cursor-pointer rounded-xl border border-line px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === receiveTarget.id || receiveLoadingLines || receiveLines.length === 0}
                onClick={() => void submitReceive(receiveTarget)}
                className="cursor-pointer rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyId === receiveTarget.id ? "Posting..." : "Verify & Post Stock"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

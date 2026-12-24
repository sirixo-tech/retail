"use client";

import { HeaderKpiChips, PageHeader, PaginationBar, StatusBadge, StatusStrip, confirmAction, notify } from "@selfx/ui";
import {
  AlertCircle,
  ArrowLeftRight,
  Ban,
  Check,
  ClipboardList,
  Download,
  Eye,
  LayoutGrid,
  List,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Truck,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconActionButton } from "@/components/procurement/icon-action-button";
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
  vehicle_number?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  discrepancy_status?: string | null;
  eway_bill_no?: string | null;
  total_value_paise?: number | null;
  notes?: string | null;
  created_at: string;
  lines?: TransferLine[];
}

interface StockItemOption {
  id: string;
  name: string;
  sku: string;
  on_hand: number;
  available: number;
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

function deriveTransferType(
  fromLoc?: LocationRow,
  toLoc?: LocationRow,
): "replenishment" | "reverse_return" | "inter_store" {
  if (fromLoc?.location_role === "warehouse" && toLoc && toLoc.location_role !== "warehouse") {
    return "replenishment";
  }
  if (fromLoc && fromLoc.location_role !== "warehouse" && toLoc?.location_role === "warehouse") {
    return "reverse_return";
  }
  return "inter_store";
}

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
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "card">("list");

  // Create Transfer modal state (decluttered)
  const [createOpen, setCreateOpen] = useState(false);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [asDraft, setAsDraft] = useState(false);
  const [fleetVehicleId, setFleetVehicleId] = useState("");
  const [transferNote, setTransferNote] = useState("");
  const [sourceItems, setSourceItems] = useState<StockItemOption[]>([]);
  const [loadingSourceItems, setLoadingSourceItems] = useState(false);
  const [draftLines, setDraftLines] = useState<Array<{ store_item_id: string; requested_qty: string }>>([
    { store_item_id: "", requested_qty: "1" },
  ]);
  const [submitting, setSubmitting] = useState(false);

  // Receive modal state
  const [receiveTarget, setReceiveTarget] = useState<TransferRow | null>(null);
  const [receiveLines, setReceiveLines] = useState<TransferLine[]>([]);
  const [receiveLoadingLines, setReceiveLoadingLines] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, { received: string; damaged: string }>>({});
  const [receiveClientUuid, setReceiveClientUuid] = useState<string>("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const receiveReqRef = useRef(0);

  async function loadAll(targetPage = page) {
    setLoading(true);
    try {
      const [trRes, stRes, destRes, fleetRes] = await Promise.all([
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

      if (!fromId) {
        const firstSource = locList.find((l) => l.location_role === "warehouse") ?? locList[0];
        if (firstSource) {
          setFromId(firstSource.id);
          const defaultDest =
            destList.find((l) => l.id !== firstSource.id && l.location_role === "store") ??
            destList.find((l) => l.id !== firstSource.id);
          if (defaultDest) setToId(defaultDest.id);
        }
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!fromId || !createOpen) return;
    const controller = new AbortController();
    setDraftLines([{ store_item_id: "", requested_qty: "1" }]);
    setSourceItems([]);
    setLoadingSourceItems(true);
    fetch(`/api/v1/stores/${fromId}/stock`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) {
          throw new Error(body?.error?.message ?? body?.message ?? `Could not load stock (HTTP ${r.status}).`);
        }
        return body;
      })
      .then((body) => {
        if (controller.signal.aborted) return;
        const items = body?.data?.items ?? body?.data ?? [];
        if (Array.isArray(items)) {
          setSourceItems(
            items.map((it: any) => {
              const onHand = Number(it.on_hand ?? 0);
              const available =
                it.available !== undefined && it.available !== null
                  ? Math.max(0, Number(it.available))
                  : Math.max(0, onHand);
              return {
                id: String(it.id ?? it.store_item_id),
                name: String(it.name ?? it.name_override ?? it.sku ?? "Item"),
                sku: String(it.sku ?? ""),
                on_hand: onHand,
                available,
              };
            }),
          );
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        notify.error(err instanceof Error ? err.message : "Could not load source branch stock.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSourceItems(false);
      });
    return () => {
      controller.abort();
    };
  }, [fromId, createOpen]);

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

  const selectedFromLoc = locationMap.get(fromId);
  const selectedToLoc = locationMap.get(toId);
  const derivedBaseType = useMemo(
    () => deriveTransferType(selectedFromLoc, selectedToLoc),
    [selectedFromLoc, selectedToLoc],
  );
  const effectiveTransferType: "replenishment" | "reverse_return" | "inter_store" | "emergency" = isUrgent
    ? "emergency"
    : derivedBaseType;

  const selectedVehicle = useMemo(
    () => fleetVehicles.find((v) => v.id === fleetVehicleId) ?? null,
    [fleetVehicles, fleetVehicleId],
  );

  const activeWarehouse =
    selectedFromLoc?.location_role === "warehouse"
      ? selectedFromLoc
      : selectedToLoc?.location_role === "warehouse"
        ? selectedToLoc
        : null;
  const willAutoApprove = Boolean(activeWarehouse?.auto_approve_transfers && !asDraft);

  // Aggregate requested qty per item so duplicate lines cannot bypass the stock guard
  const lineValidation = useMemo(() => {
    const totalsByItem = new Map<string, number>();
    for (const l of draftLines) {
      if (!l.store_item_id) continue;
      const qty = Number(l.requested_qty || 0);
      if (Number.isFinite(qty) && qty > 0) {
        totalsByItem.set(l.store_item_id, (totalsByItem.get(l.store_item_id) ?? 0) + qty);
      }
    }

    const rowErrors: Record<number, string> = {};
    let hasError = false;
    draftLines.forEach((l, idx) => {
      if (!l.store_item_id) return;
      const chosen = sourceItems.find((it) => it.id === l.store_item_id);
      const qty = Number(l.requested_qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        rowErrors[idx] = "Quantity must be greater than 0.";
        hasError = true;
        return;
      }
      if (chosen) {
        const totalForItem = totalsByItem.get(l.store_item_id) ?? qty;
        if (chosen.available <= 0) {
          rowErrors[idx] = `No available stock in ${selectedFromLoc?.name || "source"} (Available: 0).`;
          hasError = true;
        } else if (totalForItem > chosen.available) {
          rowErrors[idx] =
            totalForItem !== qty
              ? `Combined requested qty (${totalForItem}) exceeds available stock (${chosen.available}).`
              : `Requested qty (${qty}) exceeds available stock (${chosen.available}).`;
          hasError = true;
        }
      }
    });

    const validCount = draftLines.filter((l) => l.store_item_id && Number(l.requested_qty) > 0).length;
    return { rowErrors, hasError, validCount };
  }, [draftLines, sourceItems, selectedFromLoc]);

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

  async function handleCreateTransfer() {
    if (!fromId || !toId || fromId === toId) {
      notify.error("Choose different source and destination locations.");
      return;
    }
    const validLines = draftLines
      .filter((l) => l.store_item_id && Number(l.requested_qty) > 0)
      .map((l) => ({ store_item_id: l.store_item_id, requested_qty: Number(l.requested_qty) }));
    if (validLines.length === 0) {
      notify.error("Add at least one product line with quantity > 0.");
      return;
    }
    if (lineValidation.hasError) {
      notify.error("Fix stock quantity errors before creating this transfer.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/stores/${fromId}/transfer-requests`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          to_store_id: toId,
          transfer_type: effectiveTransferType,
          as_draft: asDraft,
          fleet_vehicle_id: fleetVehicleId || null,
          vehicle_number: selectedVehicle
            ? selectedVehicle.registration_number || selectedVehicle.code || null
            : null,
          driver_name: selectedVehicle?.assigned_driver_name || null,
          driver_phone: selectedVehicle?.assigned_driver_phone || null,
          notes: transferNote.trim() || null,
          return_reason: effectiveTransferType === "reverse_return" ? transferNote.trim() || null : null,
          lines: validLines,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        notify.success(
          willAutoApprove
            ? "Transfer created & auto-approved (warehouse auto-approval is ON)."
            : asDraft
              ? "Transfer saved as Draft."
              : "Transfer requested and queued for manager approval.",
        );
        setCreateOpen(false);
        setFleetVehicleId("");
        setIsUrgent(false);
        setTransferNote("");
        setDraftLines([{ store_item_id: "", requested_qty: "1" }]);
        await loadAll();
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Failed to create transfer.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function advanceStage(transfer: TransferRow, stage: string, extra: Record<string, unknown> = {}) {
    if (busyId) return;
    setBusyId(transfer.id);
    try {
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
        await loadAll();
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not update transfer stage.");
      }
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
        notify.success(`Transfer ${transfer.transfer_number || transfer.id.slice(0, 8)} receipt posted to destination stock.`);
        setReceiveTarget(null);
        setReceiveLines([]);
        await loadAll();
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
        await loadAll();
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

    // Resilient fallback: always fetch transfer document lines if list row had empty lines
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
            onClick={() => void advanceStage(t, "in_transit")}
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
        description="Move stock between warehouses and retail stores with approval controls, fleet linking, partial receipt verification, and printable challans."
        aside={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
            >
              <Plus size={14} />
              New Transfer
            </button>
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

      <OrgCentralSupplyCard onChanged={() => void loadAll()} />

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
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink cursor-pointer"
          >
            <Plus size={14} /> New Transfer
          </button>
        </div>
      ) : viewMode === "list" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/40 text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3.5 font-semibold">Transfer #</th>
                  <th className="px-4 py-3.5 font-semibold">Route</th>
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
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-amber-700 dark:text-amber-400">{ageLabel}</span>
                          {t.vehicle_number ? (
                            <span className="inline-flex items-center gap-1 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-muted">
                              <Truck className="h-2.5 w-2.5" />
                              {t.vehicle_number}
                            </span>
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
                        <div className="mt-1.5 text-[11.5px] text-muted">
                          {TRANSFER_TYPE_LABELS[t.transfer_type || "replenishment"] ||
                            (t.transfer_type || "replenishment").replace(/_/g, " ")}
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
                      <Link
                        href={`/warehouse/transfers/${t.id}`}
                        className="text-sm font-semibold text-ink hover:text-accent hover:underline"
                      >
                        {t.transfer_number || t.id.slice(0, 8).toUpperCase()}
                      </Link>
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
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line pt-2 text-[11px] text-muted">
                        <Truck className="h-3 w-3 text-accent" />
                        <span>
                          {[t.vehicle_number, t.driver_name].filter(Boolean).join(" · ")}
                        </span>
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

      {/* Decluttered Create Transfer Modal */}
      {createOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setCreateOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="New Stock Transfer"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-ink">New Stock Transfer</h2>
                <p className="text-xs text-muted">
                  Move verified stock between warehouses and retail stores with transit tracking.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close transfer modal"
                onClick={() => setCreateOpen(false)}
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* 1 & 2. Source & Destination Locations */}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-ink">
                  From (Source Location) <span className="text-danger">*</span>
                  <select
                    value={fromId}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setFromId(nextFrom);
                      if (nextFrom && nextFrom === toId) {
                        const altDest = effectiveDestinations.find((l) => l.id !== nextFrom);
                        setToId(altDest?.id ?? "");
                      }
                    }}
                    className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">Select source...</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.location_role === "warehouse" ? "Warehouse" : "Store"})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-xs font-medium text-ink">
                  To (Destination Location) <span className="text-danger">*</span>
                  <select
                    value={toId}
                    onChange={(e) => setToId(e.target.value)}
                    className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">Select destination...</option>
                    {effectiveDestinations
                      .filter((l) => l.id !== fromId)
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.location_role === "warehouse" ? "Warehouse" : "Store"})
                        </option>
                      ))}
                  </select>
                </label>
              </div>

              {/* Compact auto-derived transfer type badge pill + Urgent toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent-soft px-3 py-1 text-[11.5px] font-semibold text-accent">
                    <ArrowLeftRight className="h-3 w-3" />
                    {TRANSFER_TYPE_LABELS[effectiveTransferType]}
                  </span>
                  {activeWarehouse ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        willAutoApprove
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                      }`}
                    >
                      <ShieldCheck className="h-3 w-3" />
                      {willAutoApprove ? "Auto-approve ON" : "Requires approval"}
                    </span>
                  ) : null}
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-muted hover:text-ink">
                  <input
                    type="checkbox"
                    checked={isUrgent}
                    onChange={(e) => setIsUrgent(e.target.checked)}
                    className="cursor-pointer accent-rose-600"
                  />
                  <span>Mark urgent</span>
                </label>
              </div>

              {/* 3. Fleet Vehicle (Optional) — hidden cleanly when no fleet vehicles exist or 403 */}
              {fleetVehicles.length > 0 ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-ink">
                    Fleet Vehicle (Optional)
                    <select
                      value={fleetVehicleId}
                      onChange={(e) => setFleetVehicleId(e.target.value)}
                      className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    >
                      <option value="">Assign later at dispatch...</option>
                      {fleetVehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          {formatVehicleOptionLabel(v)}
                          {v.assigned_driver_name ? ` — Driver: ${v.assigned_driver_name}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedVehicle ? (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {selectedVehicle.assigned_driver_name ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <User className="h-3 w-3" />
                          Driver: {selectedVehicle.assigned_driver_name}
                          {selectedVehicle.assigned_driver_phone
                            ? ` · ${selectedVehicle.assigned_driver_phone}`
                            : ""}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-muted px-2.5 py-0.5 text-muted">
                          <Truck className="h-3 w-3" />
                          No default driver linked to this vehicle
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 4. Transfer Items with real stock guard */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">
                    Transfer Items <span className="text-danger">*</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraftLines((prev) => [...prev, { store_item_id: "", requested_qty: "1" }])}
                    className="cursor-pointer text-xs font-semibold text-accent hover:underline"
                  >
                    + Add Line
                  </button>
                </div>

                {loadingSourceItems ? (
                  <div className="rounded-xl border border-line bg-bg px-3 py-4 text-center text-xs text-muted">
                    Loading available stock for {selectedFromLoc?.name || "source"}...
                  </div>
                ) : (
                  draftLines.map((line, idx) => {
                    const chosen = sourceItems.find((it) => it.id === line.store_item_id);
                    const maxAvail = chosen ? chosen.available : undefined;
                    const rowErr = lineValidation.rowErrors[idx];
                    return (
                      <div key={idx} className="space-y-1">
                        <div className="flex items-center gap-2">
                          <select
                            value={line.store_item_id}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((l, i) => (i === idx ? { ...l, store_item_id: e.target.value } : l)),
                              )
                            }
                            className="h-9.5 flex-1 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                          >
                            <option value="">Select item from source...</option>
                            {sourceItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name} ({it.sku}) — Avail: {it.available}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="0.001"
                            max={maxAvail && maxAvail > 0 ? maxAvail : undefined}
                            step="any"
                            aria-label={`Quantity for line ${idx + 1}`}
                            value={line.requested_qty}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((l, i) => (i === idx ? { ...l, requested_qty: e.target.value } : l)),
                              )
                            }
                            className={`h-9.5 w-24 rounded-xl border bg-bg px-3 text-xs font-semibold tabular-nums text-ink outline-none ${
                              rowErr ? "border-danger text-danger focus:border-danger" : "border-line focus:border-accent"
                            }`}
                          />
                          {draftLines.length > 1 ? (
                            <button
                              type="button"
                              aria-label="Remove line"
                              onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                              className="cursor-pointer rounded-lg p-1.5 text-muted hover:text-danger"
                            >
                              <X size={14} />
                            </button>
                          ) : null}
                        </div>
                        {rowErr ? (
                          <p className="flex items-center gap-1 text-[11px] font-medium text-danger">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            <span>{rowErr}</span>
                          </p>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>

              {/* 5. Compact Optional Notes + Save as Draft */}
              <div className="space-y-3 border-t border-line pt-3">
                <label className="block text-xs font-medium text-ink">
                  {effectiveTransferType === "reverse_return" ? "Return Notes (Optional)" : "Notes (Optional)"}
                  <input
                    type="text"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    placeholder={
                      effectiveTransferType === "reverse_return"
                        ? "Return reason (e.g. seasonal excess, recall)..."
                        : "Gate pass ref or handling instructions..."
                    }
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={asDraft}
                    onChange={(e) => setAsDraft(e.target.checked)}
                    className="cursor-pointer"
                  />
                  <span>Save as Draft first (do not submit or auto-approve yet)</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="cursor-pointer rounded-xl border border-line px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || lineValidation.hasError || lineValidation.validCount === 0}
                onClick={() => void handleCreateTransfer()}
                className="cursor-pointer rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-accent-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting
                  ? "Saving..."
                  : asDraft
                    ? "Save Draft"
                    : willAutoApprove
                      ? "Create & Auto-Approve"
                      : "Submit Request"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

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

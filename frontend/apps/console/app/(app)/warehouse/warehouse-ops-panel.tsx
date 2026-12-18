"use client";

import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Truck,
  X,
} from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { notify } from "@selfx/ui";

type CatalogItem = {
  id: string;
  sku: string;
  name: string;
  on_hand: string;
  selling_price_paise: number | null;
};

type PickOrder = {
  id: string;
  number: string;
  lines: {
    id: string;
    name: string;
    qty?: number;
    pick_result?: string | null;
    substitute_item_id?: string | null;
  }[];
};

type ConditionBucketRow = {
  id: string;
  sku: string;
  item_name?: string | null;
  condition: string;
  qty: number;
  reason?: string | null;
  created_at?: string;
};

type TransferRow = {
  id: string;
  transfer_number: string;
  from_store_id: string;
  from_store_name: string;
  to_store_id: string;
  to_store_name: string;
  is_incoming: boolean;
  status: string;
  transfer_type?: string;
  return_reason?: string | null;
  discrepancy_status?: string;
  discrepancy_notes?: string | null;
  vehicle_number?: string | null;
  driver_name?: string | null;
  carrier_name?: string | null;
  lines: {
    id: string;
    item_name: string;
    sku: string;
    requested_qty: number;
    approved_qty?: number | null;
    dispatched_qty?: number | null;
    received_qty?: number | null;
    short_qty?: number;
    excess_qty?: number;
    damaged_qty?: number;
    discrepancy_reason?: string | null;
  }[];
};

type ChecklistRow = {
  id: string;
  checklist_type: "opening" | "closing" | "shift_handover" | "cycle_count";
  shift_label?: string | null;
  items?: { label: string; checked: boolean }[];
  notes?: string | null;
  status: string;
  completed_by_name?: string | null;
  created_at?: string;
};

type StockCountRow = {
  id: string;
  created_at?: string;
  lines?: { id: string; sku: string; item_name?: string | null; expected_qty?: number; counted_qty: number }[];
};

function csrf(): string {
  return decodeURIComponent(
    document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatInr(paise: number | null | undefined): string {
  if (paise == null) return "—";
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type WarehouseSubTab = "pick_list" | "condition_buckets" | "transfers";

export function WarehouseOpsPanel({
  storeId,
  mode,
}: {
  storeId: string | null;
  mode: WarehouseSubTab;
}) {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [stores, setStores] = useState<{ id: string; name: string; code: string }[]>([]);
  const [orders, setOrders] = useState<PickOrder[]>([]);
  const [substituteSelections, setSubstituteSelections] = useState<Record<string, string>>({});
  const [scanInputs, setScanInputs] = useState<Record<string, string>>({});

  const [buckets, setBuckets] = useState<ConditionBucketRow[]>([]);
  const [bucketItemId, setBucketItemId] = useState("");
  const [bucketCondition, setBucketCondition] = useState("damaged");
  const [bucketQty, setBucketQty] = useState("1");
  const [bucketReason, setBucketReason] = useState("");
  const [healthSubTab, setHealthSubTab] = useState<"segregation" | "cycle_count" | "checklists">("segregation");

  const [stockCounts, setStockCounts] = useState<StockCountRow[]>([]);
  const [countItemId, setCountItemId] = useState("");
  const [countQty, setCountQty] = useState("0");

  const [checklists, setChecklists] = useState<ChecklistRow[]>([]);
  const [clType, setClType] = useState<"opening" | "closing" | "shift_handover">("opening");
  const [clShift, setClShift] = useState("Morning Shift");
  const [clNotes, setClNotes] = useState("");
  const [clChecks, setClChecks] = useState<{ label: string; checked: boolean }[]>([
    { label: "Receiving dock & barcode scanners powered on", checked: true },
    { label: "Cold storage & perishable temperature within range", checked: true },
    { label: "Damaged / expired quarantine bay verified & isolated", checked: true },
    { label: "Dispatch staging lanes clear and labeled", checked: true },
  ]);

  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [trDestId, setTrDestId] = useState("");
  const [trType, setTrType] = useState<"replenishment" | "reverse_return" | "inter_store" | "emergency">("replenishment");
  const [trReturnReason, setTrReturnReason] = useState("");
  const [trItemId, setTrItemId] = useState("");
  const [trQty, setTrQty] = useState("1");
  const [trVehicle, setTrVehicle] = useState("");
  const [trDriver, setTrDriver] = useState("");
  const [trCarrier, setTrCarrier] = useState("");
  const [receiveUuidByTransfer, setReceiveUuidByTransfer] = useState<Record<string, string>>({});
  const [receivingTransfer, setReceivingTransfer] = useState<TransferRow | null>(null);
  const [recvLines, setRecvLines] = useState<
    Record<string, { received_qty: string; short_qty: string; excess_qty: string; damaged_qty: string; discrepancy_reason: string }>
  >({});
  const [recvVarianceNotes, setRecvVarianceNotes] = useState("");

  const setNotice = (msg: string | null) => {
    if (msg) notify.success(msg);
  };
  const setError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };

  const loadData = useCallback(async () => {
    const headers = { Accept: "application/json" };
    const safeJson = async (url: string) => {
      const res = await fetch(url, { credentials: "include", headers });
      return res.ok ? res.json() : null;
    };

    if (mode === "pick_list") {
      const [pickBody, storesBody] = await Promise.all([
        safeJson("/api/v1/pick-list"),
        stores.length === 0 ? safeJson("/api/v1/stores") : Promise.resolve(null),
      ]);
      if (pickBody) setOrders(Array.isArray(pickBody?.data) ? pickBody.data : []);
      if (storesBody) setStores(storesBody?.data?.stores ?? []);
    } else if (mode === "transfers" || stores.length === 0) {
      const storesBody = await safeJson("/api/v1/stores");
      if (storesBody) setStores(storesBody?.data?.stores ?? []);
    }

    if (!storeId) return;

    const [itemsBody, bktBody, trBody, clBody, cntBody] = await Promise.all([
      safeJson(`/api/v1/stores/${storeId}/items`),
      mode === "condition_buckets" ? safeJson(`/api/v1/stores/${storeId}/condition-buckets`) : Promise.resolve(null),
      mode === "transfers" ? safeJson(`/api/v1/stores/${storeId}/transfers`) : Promise.resolve(null),
      mode === "condition_buckets" ? safeJson(`/api/v1/stores/${storeId}/warehouse/checklists`) : Promise.resolve(null),
      mode === "condition_buckets" ? safeJson(`/api/v1/stores/${storeId}/counts`) : Promise.resolve(null),
    ]);

    if (itemsBody) {
      const list: CatalogItem[] = Array.isArray(itemsBody?.data) ? itemsBody.data : [];
      setItems(list);
      if (!bucketItemId && list[0]?.id) setBucketItemId(list[0].id);
      if (!countItemId && list[0]?.id) setCountItemId(list[0].id);
      if (!trItemId && list[0]?.id) setTrItemId(list[0].id);
    }
    if (bktBody) {
      setBuckets(Array.isArray(bktBody?.data) ? bktBody.data : []);
    }
    if (trBody) {
      setTransfers(Array.isArray(trBody?.data) ? trBody.data : []);
    }
    if (clBody) {
      setChecklists(Array.isArray(clBody?.data) ? clBody.data : []);
    }
    if (cntBody) {
      setStockCounts(Array.isArray(cntBody?.data) ? cntBody.data : []);
    }
  }, [storeId, mode, stores.length, bucketItemId, countItemId, trItemId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function pickLine(orderId: string, lineId: string, result: "picked" | "unavailable" | "substituted" | "damaged") {
    setError(null);
    setNotice(null);
    const subId = substituteSelections[lineId] || "";
    if (result === "substituted" && !subId) {
      setError("Select a replacement catalog item from the dropdown before marking Substituted.");
      return;
    }
    const res = await fetch(`/api/v1/orders/${orderId}/lines/${lineId}/pick`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        result,
        substitute_item_id: result === "substituted" ? subId : null,
        scanned_barcode: scanInputs[lineId]?.trim() || null,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not update pick line.");
      return;
    }
    setNotice(`Line marked ${result}.`);
    await loadData();
  }

  async function submitConditionBucket(e: FormEvent) {
    e.preventDefault();
    if (!storeId) return;
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/v1/stores/${storeId}/condition-buckets`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        store_item_id: bucketItemId,
        condition: bucketCondition,
        qty: Number(bucketQty),
        reason: bucketReason,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not segregate stock.");
      return;
    }
    setBucketReason("");
    setNotice(`Segregated into ${bucketCondition.replaceAll("_", " ")} bucket.`);
    await loadData();
  }

  async function submitCycleCount(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !countItemId) return;
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/v1/stores/${storeId}/counts`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        lines: [{ store_item_id: countItemId, counted_qty: Number(countQty) }],
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not record cycle count.");
      return;
    }
    setNotice("Cycle count posted and ledger variance reconciled.");
    await loadData();
  }

  async function submitChecklist(e: FormEvent) {
    e.preventDefault();
    if (!storeId) return;
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/v1/stores/${storeId}/warehouse/checklists`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        checklist_type: clType,
        shift_label: clShift.trim() || null,
        items: clChecks,
        notes: clNotes.trim() || null,
        status: "completed",
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not save warehouse checklist.");
      return;
    }
    setClNotes("");
    setNotice(`Logged ${clType.replaceAll("_", " ")} verification checklist.`);
    await loadData();
  }

  async function submitTransferRequest(e: FormEvent) {
    e.preventDefault();
    if (!storeId) return;
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/v1/stores/${storeId}/transfer-requests`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        to_store_id: trDestId,
        transfer_type: trType,
        return_reason: trType === "reverse_return" ? trReturnReason.trim() || null : null,
        vehicle_number: trVehicle.trim() || null,
        driver_name: trDriver.trim() || null,
        carrier_name: trCarrier.trim() || null,
        lines: [{ store_item_id: trItemId, requested_qty: Number(trQty) }],
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not raise transfer request.");
      return;
    }
    setTrReturnReason("");
    setNotice("Inter-location transfer request created (`status = requested`).");
    await loadData();
  }

  async function advanceTransfer(transferId: string, stage: "approved" | "picking" | "in_transit") {
    if (!storeId) return;
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/v1/stores/${storeId}/transfers/${transferId}/stage`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({ stage }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not advance transfer stage.");
      return;
    }
    setNotice(`Transfer moved to ${stage.replaceAll("_", " ")}.`);
    await loadData();
  }

  function openReceiveTransferModal(tr: TransferRow) {
    const map: Record<string, { received_qty: string; short_qty: string; excess_qty: string; damaged_qty: string; discrepancy_reason: string }> = {};
    tr.lines.forEach((l) => {
      const disp = l.dispatched_qty ?? l.requested_qty;
      map[l.id] = {
        received_qty: String(disp),
        short_qty: "0",
        excess_qty: "0",
        damaged_qty: "0",
        discrepancy_reason: "",
      };
    });
    setRecvLines(map);
    setRecvVarianceNotes("");
    setReceivingTransfer(tr);
  }

  async function confirmTransferReceipt(e?: FormEvent) {
    if (e) e.preventDefault();
    const tr = receivingTransfer;
    if (!tr) return;
    setError(null);
    setNotice(null);
    const existingUuid = receiveUuidByTransfer[tr.id] ?? crypto.randomUUID();
    if (!receiveUuidByTransfer[tr.id]) {
      setReceiveUuidByTransfer((prev) => ({ ...prev, [tr.id]: existingUuid }));
    }
    const res = await fetch(`/api/v1/stores/${tr.to_store_id}/transfers/${tr.id}/receive`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({
        client_uuid: existingUuid,
        variance_notes: recvVarianceNotes.trim() || null,
        lines: tr.lines.map((l) => {
          const entry = recvLines[l.id];
          return {
            line_id: l.id,
            received_qty: Number(entry?.received_qty ?? (l.dispatched_qty ?? l.requested_qty)),
            short_qty: Number(entry?.short_qty ?? 0),
            excess_qty: Number(entry?.excess_qty ?? 0),
            damaged_qty: Number(entry?.damaged_qty ?? 0),
            discrepancy_reason: entry?.discrepancy_reason.trim() || null,
          };
        }),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(body?.error?.message ?? "Could not confirm transfer receipt.");
      return;
    }
    setReceivingTransfer(null);
    setNotice("Destination receipt recorded cleanly via stock ledger.");
    await loadData();
  }

  async function resolveTransferDiscrepancy(tr: TransferRow, resolution: "accept_short" | "restock_source" | "write_off" | "close") {
    if (!storeId) return;
    setError(null);
    const res = await fetch(`/api/v1/stores/${storeId}/transfers/${tr.id}/resolve-discrepancy`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
      body: JSON.stringify({ resolution, notes: `Resolved as ${resolution}` }),
    });
    if (res.ok) {
      setNotice(`Transfer discrepancy resolved (${resolution.replaceAll("_", " ")}).`);
      await loadData();
    } else {
      setError("Failed resolving discrepancy.");
    }
  }

  return (
    <div className="space-y-5">
      {/* 1. PICK LIST & BARCODE SCAN */}
      {mode === "pick_list" ? (
        <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <div>
              <h2 className="text-[15.5px] font-semibold text-ink">Pick List &amp; Barcode Verification</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Scan item barcodes during fulfillment and mark lines picked, unavailable, substituted with a replacement item, or damaged. Totals recalculate automatically.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full border border-line bg-bg px-3 py-1 font-semibold text-ink">
                {orders.length} active {orders.length === 1 ? "order" : "orders"}
              </span>
            </div>
          </div>

          {orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface-muted/30 p-10 text-center">
              <ClipboardCheck size={26} className="mx-auto text-muted" />
              <p className="mt-2 text-[13.5px] font-semibold text-ink">All caught up — no orders waiting in pick queue</p>
              <p className="mt-1 text-xs text-muted">Incoming online and warehouse fulfillment orders will appear here automatically.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {orders.map((order) => (
                <div key={order.id} className="rounded-xl border border-line bg-bg/50 p-4">
                  <div className="flex items-center justify-between border-b border-line pb-2.5">
                    <span className="font-mono text-[13.5px] font-semibold text-ink">Order #{order.number}</span>
                    <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                      {order.lines.length} line(s)
                    </span>
                  </div>
                  <div className="mt-3 divide-y divide-line">
                    {order.lines.map((line) => (
                      <div key={line.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div>
                          <div className="text-[13.5px] font-semibold text-ink">
                            {line.name} {line.qty ? `× ${line.qty}` : ""}
                          </div>
                          {line.pick_result ? (
                            <span className="mt-1 inline-flex rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold uppercase text-accent">
                              Status: {line.pick_result}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            value={scanInputs[line.id] ?? ""}
                            onChange={(e) => setScanInputs({ ...scanInputs, [line.id]: e.target.value })}
                            placeholder="Scan barcode"
                            className="h-8.5 w-36 rounded-lg border border-line bg-surface px-2.5 font-mono text-[12px] text-ink outline-none focus:border-accent"
                          />
                          <select
                            value={substituteSelections[line.id] ?? ""}
                            onChange={(e) => setSubstituteSelections({ ...substituteSelections, [line.id]: e.target.value })}
                            className="h-8.5 max-w-[210px] rounded-lg border border-line bg-surface px-2 text-[12px] text-ink outline-none focus:border-accent"
                          >
                            <option value="">Replacement item (if substituted)...</option>
                            {items.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name} ({it.sku})
                              </option>
                            ))}
                          </select>
                          {(["picked", "unavailable", "substituted", "damaged"] as const).map((resKey) => (
                            <button
                              key={resKey}
                              type="button"
                              onClick={() => void pickLine(order.id, line.id, resKey)}
                              className={`h-8.5 rounded-lg border px-2.5 text-[12px] font-semibold capitalize transition cursor-pointer ${
                                line.pick_result === resKey
                                  ? "border-accent bg-accent text-accent-ink"
                                  : "border-line bg-surface text-ink hover:bg-surface-muted"
                              }`}
                            >
                              {resKey}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* 2. STOCK HEALTH: CONDITION SEGREGATION, CYCLE COUNTS & CHECKLISTS */}
      {mode === "condition_buckets" ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-2">
            <div className="flex items-center gap-1">
              {(
                [
                  ["segregation", `Condition Segregation (${buckets.length})`],
                  ["cycle_count", `Cycle Counts (${stockCounts.length})`],
                  ["checklists", `Shift & Audit Checklists (${checklists.length})`],
                ] as const
              ).map(([subKey, subLabel]) => (
                <button
                  key={subKey}
                  type="button"
                  onClick={() => setHealthSubTab(subKey)}
                  className={`h-8.5 rounded-lg px-3.5 text-xs font-semibold transition cursor-pointer ${
                    healthSubTab === subKey
                      ? "bg-accent text-accent-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {subLabel}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3 px-2 text-xs text-muted">
              <span>Sellable SKUs: <strong className="text-ink">{items.length}</strong></span>
              <span>Quarantined/Damaged: <strong className="text-ink">{buckets.reduce((a, b) => a + Number(b.qty || 0), 0)}</strong></span>
            </div>
          </div>

          {healthSubTab === "segregation" ? (
            <div className="grid gap-6 lg:grid-cols-[1fr_1.35fr]">
              <form onSubmit={submitConditionBucket} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="border-b border-line pb-3">
                  <h2 className="text-[15px] font-semibold text-ink">Segregate Non-Sellable Stock</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Separate damaged, expired, near-expiry, quarantined, and write-off units from active sellable inventory.
                  </p>
                </div>

                <label className="block text-[13px] font-semibold text-ink">
                  Item
                  <select
                    required
                    value={bucketItemId}
                    onChange={(e) => setBucketItemId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                  >
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({it.sku}) · Sellable: {it.on_hand}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-[13px] font-semibold text-ink">
                    Condition Bucket
                    <select
                      value={bucketCondition}
                      onChange={(e) => setBucketCondition(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                    >
                      <option value="damaged">Damaged</option>
                      <option value="expired">Expired</option>
                      <option value="near_expiry">Near-expiry (monitored)</option>
                      <option value="quarantined">Quarantined (QC hold)</option>
                      <option value="write_off">Write-off</option>
                    </select>
                  </label>

                  <label className="block text-[13px] font-semibold text-ink">
                    Quantity
                    <input
                      required
                      type="number"
                      min="0.001"
                      step="any"
                      value={bucketQty}
                      onChange={(e) => setBucketQty(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] font-normal text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>

                <label className="block text-[13px] font-semibold text-ink">
                  Reason / Inspection Remarks <span className="text-rose-500">*</span>
                  <input
                    required
                    value={bucketReason}
                    onChange={(e) => setBucketReason(e.target.value)}
                    placeholder="e.g., Torn outer carton at dock inspection"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                  />
                </label>

                <button
                  type="submit"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  Record Segregation
                </button>
              </form>

              <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <h2 className="border-b border-line pb-3 text-[15px] font-semibold text-ink">
                  Segregated Stock Buckets ({buckets.length})
                </h2>
                <div className="mt-4 overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b border-line bg-surface-muted/60 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-4 py-3">Item</th>
                        <th className="px-4 py-3">Bucket</th>
                        <th className="px-4 py-3 text-right">Qty</th>
                        <th className="px-4 py-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {buckets.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-muted">
                            No damaged, expired, quarantined, or written-off stock recorded.
                          </td>
                        </tr>
                      ) : (
                        buckets.map((b) => (
                          <tr key={b.id}>
                            <td className="px-4 py-3">
                              <div className="font-semibold text-ink">{b.item_name || b.sku}</div>
                              <div className="font-mono text-[11px] text-muted">{b.sku}</div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-rose-700">
                                {b.condition.replaceAll("_", " ")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-ink">{b.qty}</td>
                            <td className="px-4 py-3 text-muted">{b.reason || "—"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : healthSubTab === "cycle_count" ? (
            <div className="grid gap-6 lg:grid-cols-[1fr_1.35fr]">
              <form onSubmit={submitCycleCount} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="border-b border-line pb-3">
                  <h2 className="text-[15px] font-semibold text-ink">Post Warehouse Cycle Count</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Enter verified physical bin counts to automatically reconcile stock ledger variance.
                  </p>
                </div>
                <label className="block text-[13px] font-semibold text-ink">
                  Item to Count
                  <select
                    required
                    value={countItemId}
                    onChange={(e) => setCountItemId(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                  >
                    {items.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name} ({it.sku}) · Book Qty: {it.on_hand}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[13px] font-semibold text-ink">
                  Physical Counted Quantity
                  <input
                    required
                    type="number"
                    min="0"
                    step="any"
                    value={countQty}
                    onChange={(e) => setCountQty(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <button
                  type="submit"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  <ClipboardCheck size={15} />
                  Post Cycle Count
                </button>
              </form>

              <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <h2 className="border-b border-line pb-3 text-[15px] font-semibold text-ink">
                  Recent Cycle Counts ({stockCounts.length})
                </h2>
                <div className="mt-4 space-y-2.5">
                  {stockCounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line p-8 text-center text-xs text-muted">
                      No physical cycle counts recorded for this warehouse yet.
                    </div>
                  ) : (
                    stockCounts.map((sc) => (
                      <div key={sc.id} className="rounded-xl border border-line bg-bg/50 p-3.5 text-xs">
                        <div className="flex items-center justify-between font-semibold text-ink">
                          <span className="font-mono">Count #{sc.id.slice(0, 8)}</span>
                          <span className="text-[11px] text-muted">{sc.created_at ? new Date(sc.created_at).toLocaleString() : ""}</span>
                        </div>
                        <div className="mt-2 divide-y divide-line">
                          {(sc.lines ?? []).map((line) => (
                            <div key={line.id} className="flex items-center justify-between py-1">
                              <span>{line.item_name || line.sku}</span>
                              <span className="font-mono font-semibold text-ink">Counted: {line.counted_qty}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-[1fr_1.35fr]">
              <form onSubmit={submitChecklist} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <div className="border-b border-line pb-3">
                  <h2 className="text-[15px] font-semibold text-ink">Log Warehouse Verification Checklist</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Submit daily opening, shift handover, or end-of-day closing checks with audit timestamp.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-[13px] font-semibold text-ink">
                    Checklist Type
                    <select
                      value={clType}
                      onChange={(e) => setClType(e.target.value as "opening" | "closing" | "shift_handover")}
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                    >
                      <option value="opening">Opening Checklist</option>
                      <option value="shift_handover">Shift Handover</option>
                      <option value="closing">Closing Checklist</option>
                    </select>
                  </label>
                  <label className="block text-[13px] font-semibold text-ink">
                    Shift Label
                    <input
                      value={clShift}
                      onChange={(e) => setClShift(e.target.value)}
                      placeholder="e.g., Morning Shift"
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
                <div className="space-y-2 rounded-xl border border-line bg-bg/60 p-3">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">Verification Items</div>
                  {clChecks.map((item, idx) => (
                    <label key={item.label} className="flex items-center gap-2.5 text-xs text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() =>
                          setClChecks((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, checked: !c.checked } : c)),
                          )
                        }
                        className="size-4 accent-accent"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
                <label className="block text-[13px] font-semibold text-ink">
                  Supervisor Remarks
                  <input
                    value={clNotes}
                    onChange={(e) => setClNotes(e.target.value)}
                    placeholder="Optional discrepancy or cold-chain notes"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <button
                  type="submit"
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  <ClipboardList size={15} />
                  Submit Checklist
                </button>
              </form>

              <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
                <h2 className="border-b border-line pb-3 text-[15px] font-semibold text-ink">
                  Completed Checklists ({checklists.length})
                </h2>
                <div className="mt-4 space-y-2.5">
                  {checklists.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line p-8 text-center text-xs text-muted">
                      No opening, closing, or shift handover checklists logged yet.
                    </div>
                  ) : (
                    checklists.map((cl) => (
                      <div key={cl.id} className="rounded-xl border border-line bg-bg/50 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CheckCircle2 size={14} className="text-emerald-600" />
                            <span className="font-semibold capitalize text-ink">{cl.checklist_type.replaceAll("_", " ")}</span>
                            {cl.shift_label && (
                              <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted">
                                {cl.shift_label}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-muted">
                            {cl.completed_by_name ? `${cl.completed_by_name} · ` : ""}
                            {cl.created_at ? new Date(cl.created_at).toLocaleString() : ""}
                          </span>
                        </div>
                        {cl.notes && <p className="mt-1.5 text-muted">{cl.notes}</p>}
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      ) : null}

      {/* 4. SIX-STAGE INTER-LOCATION TRANSFERS */}
      {mode === "transfers" ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_1.45fr]">
          <form onSubmit={submitTransferRequest} className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="border-b border-line pb-3">
              <h2 className="text-[15px] font-semibold text-ink">Raise Inter-Location Stock Transfer</h2>
              <p className="mt-0.5 text-[12px] text-muted">
                6-Stage workflow: Requested → Approved → Picking → Dispatched (In Transit) → Received. Destination stock increases only upon confirmed receipt.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[13px] font-semibold text-ink">
                Transfer Type
                <select
                  value={trType}
                  onChange={(e) => setTrType(e.target.value as any)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                >
                  <option value="replenishment">Warehouse → Store Replenishment</option>
                  <option value="reverse_return">Store → Warehouse Reverse Return</option>
                  <option value="inter_store">Inter-Store Balancing</option>
                  <option value="emergency">Emergency Urgent Stock</option>
                </select>
              </label>
              <label className="block text-[13px] font-semibold text-ink">
                Destination Branch / Warehouse
                <select
                  required
                  value={trDestId}
                  onChange={(e) => setTrDestId(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                >
                  <option value="">Select destination</option>
                  {stores
                    .filter((s) => s.id !== storeId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                </select>
              </label>
            </div>
            {trType === "reverse_return" && (
              <label className="block text-[13px] font-semibold text-ink">
                Reverse Return Reason
                <input
                  value={trReturnReason}
                  onChange={(e) => setTrReturnReason(e.target.value)}
                  placeholder="Overstock, damaged batch, recall, seasonal rotation..."
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[13px] font-semibold text-ink">
                Item
                <select
                  required
                  value={trItemId}
                  onChange={(e) => setTrItemId(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-normal text-ink outline-none focus:border-accent"
                >
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({it.sku})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[13px] font-semibold text-ink">
                Requested Qty
                <input
                  required
                  type="number"
                  min="0.001"
                  step="any"
                  value={trQty}
                  onChange={(e) => setTrQty(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] font-normal text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <input
                value={trVehicle}
                onChange={(e) => setTrVehicle(e.target.value)}
                placeholder="Vehicle #"
                className="h-9 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              />
              <input
                value={trDriver}
                onChange={(e) => setTrDriver(e.target.value)}
                placeholder="Driver name"
                className="h-9 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              />
              <input
                value={trCarrier}
                onChange={(e) => setTrCarrier(e.target.value)}
                placeholder="Carrier"
                className="h-9 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              />
            </div>

            <button
              type="submit"
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
            >
              <Truck size={15} />
              Create Transfer Request
            </button>
          </form>

          <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <h2 className="border-b border-line pb-3 text-[15px] font-semibold text-ink">
              Inter-Location Transfers ({transfers.length})
            </h2>
            <div className="mt-4 space-y-3">
              {transfers.length === 0 ? (
                <div className="p-6 text-center text-[13px] text-muted">No transfers recorded for this location.</div>
              ) : (
                transfers.map((tr) => {
                  const stages = ["requested", "approved", "picking", "in_transit", "received", "closed"];
                  const normalizedStage = tr.status === "partially_received" || tr.status === "discrepancy_open" ? "received" : tr.status;
                  const currentStageIdx = Math.max(0, stages.indexOf(normalizedStage));
                  return (
                    <div key={tr.id} className="rounded-xl border border-line bg-surface-muted/20 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
                          <span className="font-mono">{tr.transfer_number}</span>
                          {tr.transfer_type && tr.transfer_type !== "replenishment" && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-800 border border-amber-200">
                              {tr.transfer_type.replaceAll("_", " ")}
                            </span>
                          )}
                          <span className="text-muted">·</span>
                          <span>{tr.from_store_name}</span>
                          <ArrowRight size={13} className="text-muted" />
                          <span>{tr.to_store_name}</span>
                        </div>
                        <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold uppercase text-accent">
                          {tr.status.replaceAll("_", " ")}
                        </span>
                      </div>

                      {/* 6-Stage Progress Pipeline */}
                      <div className="grid grid-cols-6 gap-1">
                        {stages.map((st, idx) => (
                          <div key={st} className="space-y-1">
                            <div
                              className={`h-1.5 rounded-full transition ${
                                idx <= currentStageIdx ? "bg-accent" : "bg-line"
                              }`}
                            />
                            <div className={`text-[10px] font-semibold capitalize truncate ${idx <= currentStageIdx ? "text-ink" : "text-muted"}`}>
                              {st.replaceAll("_", " ")}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="text-[12px] text-muted">
                        {tr.lines.map((l) => (
                          <div key={l.id} className="flex flex-wrap justify-between gap-2">
                            <span className="font-medium text-ink">{l.item_name}</span>
                            <span className="font-mono">
                              Req: {l.requested_qty} · App: {l.approved_qty ?? "—"} · Disp: {l.dispatched_qty ?? "—"} · Rec:{" "}
                              {l.received_qty ?? "—"}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="text-[11.5px] text-muted">
                          {[tr.vehicle_number && `Vehicle: ${tr.vehicle_number}`, tr.driver_name && `Driver: ${tr.driver_name}`, tr.carrier_name && `Carrier: ${tr.carrier_name}`]
                            .filter(Boolean)
                            .join(" · ") || "Internal stock movement"}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Link
                            href={`/warehouse/transfers/${tr.id}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-[12px] font-semibold text-blue-700 hover:bg-blue-100"
                          >
                            <ClipboardList className="h-3.5 w-3.5" />
                            Quotation &amp; Slip
                          </Link>
                          {tr.status === "requested" ? (
                            <button
                              type="button"
                              onClick={() => void advanceTransfer(tr.id, "approved")}
                              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                            >
                              Approve
                            </button>
                          ) : null}
                          {tr.status === "approved" ? (
                            <button
                              type="button"
                              onClick={() => void advanceTransfer(tr.id, "picking")}
                              className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                            >
                              Start Picking
                            </button>
                          ) : null}
                          {tr.status === "picking" ? (
                            <button
                              type="button"
                              onClick={() => void advanceTransfer(tr.id, "in_transit")}
                              className="h-8 rounded-lg bg-accent px-2.5 text-[12px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                            >
                              Dispatch (In Transit)
                            </button>
                          ) : null}
                          {tr.status === "in_transit" ? (
                            <button
                              type="button"
                              onClick={() => openReceiveTransferModal(tr)}
                              className="h-8 rounded-lg bg-emerald-600 px-3 text-[12px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              Receive &amp; Verify Variance
                            </button>
                          ) : null}
                          {(tr.status === "partially_received" || tr.status === "discrepancy_open") ? (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => void resolveTransferDiscrepancy(tr, "restock_source")}
                                className="h-8 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-[11.5px] font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                              >
                                Restock Short to Source
                              </button>
                              <button
                                type="button"
                                onClick={() => void resolveTransferDiscrepancy(tr, "accept_short")}
                                className="h-8 rounded-lg bg-slate-800 px-2.5 text-[11.5px] font-semibold text-white hover:bg-slate-900 cursor-pointer"
                              >
                                Close Variance
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {receivingTransfer && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <form onSubmit={(e) => void confirmTransferReceipt(e)} className="w-full max-w-2xl rounded-2xl border border-line bg-surface p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <div>
                    <h3 className="text-[16px] font-bold text-ink">Receive Transfer {receivingTransfer.transfer_number}</h3>
                    <p className="text-[12px] text-muted">{receivingTransfer.from_store_name} → {receivingTransfer.to_store_name}</p>
                  </div>
                  <button type="button" onClick={() => setReceivingTransfer(null)} className="cursor-pointer"><X size={18} /></button>
                </div>

                <div className="space-y-3">
                  {receivingTransfer.lines.map((l) => {
                    const entry = recvLines[l.id] || { received_qty: String(l.dispatched_qty ?? l.requested_qty), short_qty: "0", excess_qty: "0", damaged_qty: "0", discrepancy_reason: "" };
                    return (
                      <div key={l.id} className="rounded-xl border border-line p-3 space-y-2">
                        <div className="flex justify-between text-[13px] font-semibold text-ink">
                          <span>{l.item_name} ({l.sku})</span>
                          <span className="font-mono text-muted">Dispatched: {l.dispatched_qty ?? l.requested_qty}</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                          <label className="text-[11px] font-semibold text-muted">
                            Accepted Qty
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.received_qty}
                              onChange={(e) => setRecvLines((p) => ({ ...p, [l.id]: { ...entry, received_qty: e.target.value } }))}
                              className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-[12px] text-ink"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-muted">
                            Short Qty
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.short_qty}
                              onChange={(e) => setRecvLines((p) => ({ ...p, [l.id]: { ...entry, short_qty: e.target.value } }))}
                              className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-[12px] text-ink"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-muted">
                            Excess Qty
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.excess_qty}
                              onChange={(e) => setRecvLines((p) => ({ ...p, [l.id]: { ...entry, excess_qty: e.target.value } }))}
                              className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-[12px] text-ink"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-muted">
                            Damaged Qty
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={entry.damaged_qty}
                              onChange={(e) => setRecvLines((p) => ({ ...p, [l.id]: { ...entry, damaged_qty: e.target.value } }))}
                              className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-[12px] text-ink"
                            />
                          </label>
                          <label className="text-[11px] font-semibold text-muted">
                            Reason
                            <input
                              value={entry.discrepancy_reason}
                              onChange={(e) => setRecvLines((p) => ({ ...p, [l.id]: { ...entry, discrepancy_reason: e.target.value } }))}
                              placeholder="Optional note"
                              className="mt-1 h-8 w-full rounded-lg border border-line px-2 text-[12px] text-ink"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <label className="block text-[12px] font-semibold text-ink">
                  Overall Variance / Receipt Notes
                  <textarea
                    rows={2}
                    value={recvVarianceNotes}
                    onChange={(e) => setRecvVarianceNotes(e.target.value)}
                    placeholder="Seal number, damaged carton notes..."
                    className="mt-1 w-full rounded-xl border border-line p-2.5 text-[12.5px] text-ink"
                  />
                </label>

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setReceivingTransfer(null)} className="rounded-xl border border-line px-4 py-2 text-[12.5px] font-semibold cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" className="rounded-xl bg-emerald-600 px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-emerald-700 cursor-pointer">
                    Confirm Receipt &amp; Post Ledger
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

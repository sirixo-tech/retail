"use client";

import { Button, HeaderKpiChips, Modal, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  ArrowDownToLine,
  Boxes,
  History,
  Layers,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

interface LocationOpt {
  id: string;
  name: string;
  location_role?: string;
}

interface BinBalanceItem {
  store_item_id: string;
  sku: string;
  name_override?: string | null;
  qty: number;
}

interface BinRow {
  id: string;
  zone: string;
  aisle?: string | null;
  rack?: string | null;
  shelf?: string | null;
  bin_code: string;
  status: string;
  total_qty: number;
  items?: BinBalanceItem[];
}

interface PutawayRow {
  id: string;
  bin_id: string;
  bin_code: string;
  zone: string;
  store_item_id: string;
  sku: string;
  item_name?: string | null;
  qty: number;
  scanned_barcode?: string | null;
  notes?: string | null;
  created_at: string;
}

interface StoreItemOpt {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  on_hand: string | number;
}

function readXsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function WarehouseBinsAndPutawayPage() {
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [storeId, setStoreId] = useState("");
  const [bins, setBins] = useState<BinRow[]>([]);
  const [putaways, setPutaways] = useState<PutawayRow[]>([]);
  const [items, setItems] = useState<StoreItemOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"bins" | "putaways">("bins");
  const [search, setSearch] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");

  // Create Bin Modal
  const [binModalOpen, setBinModalOpen] = useState(false);
  const [zone, setZone] = useState("ZONE-A");
  const [aisle, setAisle] = useState("A1");
  const [rack, setRack] = useState("R1");
  const [shelf, setShelf] = useState("S1");
  const [binCode, setBinCode] = useState("");
  const [savingBin, setSavingBin] = useState(false);

  // Putaway Modal
  const [putawayOpen, setPutawayOpen] = useState(false);
  const [pwBinId, setPwBinId] = useState("");
  const [pwItemId, setPwItemId] = useState("");
  const [pwQty, setPwQty] = useState("");
  const [pwBarcode, setPwBarcode] = useState("");
  const [pwNotes, setPwNotes] = useState("");
  const [savingPutaway, setSavingPutaway] = useState(false);

  const loadAll = useCallback(async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    try {
      const [binsRes, pwRes, itemsRes] = await Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/bins`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/putaways`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/items`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);
      if (binsRes.ok) {
        const j = (await binsRes.json().catch(() => ({}))) as { data?: BinRow[] };
        setBins(Array.isArray(j.data) ? j.data : []);
      } else {
        setBins([]);
      }
      if (pwRes.ok) {
        const j = (await pwRes.json().catch(() => ({}))) as { data?: PutawayRow[] };
        setPutaways(Array.isArray(j.data) ? j.data : []);
      } else {
        setPutaways([]);
      }
      if (itemsRes.ok) {
        const j = (await itemsRes.json().catch(() => ({}))) as { data?: StoreItemOpt[] };
        setItems(Array.isArray(j.data) ? j.data : []);
      } else {
        setItems([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([wh, st]) => {
        const whList: LocationOpt[] = Array.isArray(wh?.data?.warehouses)
          ? wh.data.warehouses
          : Array.isArray(wh?.data)
            ? wh.data
            : [];
        const stList: LocationOpt[] = Array.isArray(st?.data?.stores)
          ? st.data.stores
          : Array.isArray(st?.data)
            ? st.data
            : [];
        const map = new Map<string, LocationOpt>();
        for (const w of whList) map.set(w.id, { ...w, location_role: "warehouse" });
        for (const s of stList) {
          if (!map.has(s.id)) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        }
        const merged = Array.from(map.values());
        setLocations(merged);
        const initial = merged[0]?.id || "";
        setStoreId(initial);
        if (initial) void loadAll(initial);
        else setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [loadAll]);

  const zones = useMemo(
    () => Array.from(new Set(bins.map((b) => b.zone).filter(Boolean))).sort(),
    [bins],
  );

  // Pick-path sorted bins (Zone → Aisle → Rack → Shelf → Bin Code)
  const filteredBins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bins]
      .filter((b) => {
        if (zoneFilter && b.zone !== zoneFilter) return false;
        if (!q) return true;
        return (
          b.bin_code.toLowerCase().includes(q) ||
          b.zone.toLowerCase().includes(q) ||
          (b.aisle || "").toLowerCase().includes(q) ||
          (b.rack || "").toLowerCase().includes(q) ||
          (b.items ?? []).some(
            (i) =>
              i.sku.toLowerCase().includes(q) ||
              (i.name_override || "").toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) =>
        `${a.zone}-${a.aisle || ""}-${a.rack || ""}-${a.shelf || ""}-${a.bin_code}`.localeCompare(
          `${b.zone}-${b.aisle || ""}-${b.rack || ""}-${b.shelf || ""}-${b.bin_code}`,
        ),
      );
  }, [bins, search, zoneFilter]);

  const totalUnitsStored = useMemo(
    () => bins.reduce((sum, b) => sum + Number(b.total_qty || 0), 0),
    [bins],
  );

  async function handleCreateBin(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !zone.trim() || !binCode.trim() || savingBin) return;
    setSavingBin(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/bins`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          zone: zone.trim(),
          aisle: aisle.trim() || null,
          rack: rack.trim() || null,
          shelf: shelf.trim() || null,
          bin_code: binCode.trim().toUpperCase(),
          status: "active",
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        notify.error(body.error?.message || "Could not create storage bin.");
        return;
      }
      notify.success(`Created bin ${binCode.trim().toUpperCase()}.`);
      setBinModalOpen(false);
      setBinCode("");
      await loadAll(storeId);
    } finally {
      setSavingBin(false);
    }
  }

  async function handlePostPutaway(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !pwBinId || !pwItemId || !pwQty || savingPutaway) return;
    const qtyNum = Number(pwQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Enter a positive putaway quantity.");
      return;
    }
    setSavingPutaway(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const clientUuid =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `pw-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/putaways`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          client_uuid: clientUuid,
          bin_id: pwBinId,
          store_item_id: pwItemId,
          qty: qtyNum,
          scanned_barcode: pwBarcode.trim() || null,
          notes: pwNotes.trim() || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      if (!res.ok) {
        notify.error(body.error?.message || "Could not record putaway.");
        return;
      }
      notify.success("Stock putaway posted to bin.");
      setPutawayOpen(false);
      setPwQty("");
      setPwBarcode("");
      setPwNotes("");
      await loadAll(storeId);
    } finally {
      setSavingPutaway(false);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Warehouse Bins, Rack Putaway & Pick-Path"
        description="Organize storage zones, aisles, racks, and shelves with pick-path ordering and barcode-verified putaway movements."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
              <Warehouse size={14} className="text-ink-2" />
              <select
                value={storeId}
                onChange={(e) => {
                  const next = e.target.value;
                  setStoreId(next);
                  void loadAll(next);
                }}
                className="bg-transparent text-xs font-medium text-ink focus:outline-none"
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.location_role === "warehouse" ? "Warehouse" : "Store"})
                  </option>
                ))}
              </select>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setPwBinId(bins[0]?.id || "");
                setPutawayOpen(true);
              }}
              disabled={bins.length === 0}
            >
              <ArrowDownToLine size={14} />
              Record Putaway
            </Button>
            <Button size="sm" onClick={() => setBinModalOpen(true)}>
              <Plus size={14} />
              Add Bin / Rack
            </Button>
            <button
              type="button"
              onClick={() => void loadAll(storeId)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "storage bins", value: bins.length, icon: <MapPin size={13} /> },
          { label: "zones", value: zones.length, icon: <Layers size={13} /> },
          { label: "units binned", value: totalUnitsStored, tone: "ok", icon: <Boxes size={13} /> },
          { label: "putaway logs", value: putaways.length, icon: <History size={13} /> },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setTab("bins")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "bins" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
            }`}
          >
            <MapPin size={14} />
            Pick-Path Bin Map ({bins.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("putaways")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "putaways" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
            }`}
          >
            <History size={14} />
            Putaway Ledger ({putaways.length})
          </button>
        </div>

        {tab === "bins" ? (
          <div className="flex flex-wrap items-center gap-2">
            {zones.length > 0 ? (
              <select
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">All Zones</option>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search bin code, zone, SKU..."
                className="h-9 w-56 rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-ink-2">
          Loading bins and putaway ledger...
        </div>
      ) : tab === "bins" ? (
        filteredBins.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
            <MapPin className="mx-auto h-9 w-9 text-ink-3" />
            <h3 className="mt-3 text-sm font-semibold text-ink">No storage bins configured yet</h3>
            <p className="mt-1 text-xs text-ink-2">
              Create your first Zone / Aisle / Rack bin to enable guided putaway and FEFO pick paths.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredBins.map((b, idx) => (
              <div
                key={b.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent">
                          PICK #{idx + 1}
                        </span>
                        <h3 className="font-mono text-sm font-bold text-ink">{b.bin_code}</h3>
                      </div>
                      <p className="mt-1 text-[11.5px] text-ink-2">
                        {[b.zone, b.aisle && `Aisle ${b.aisle}`, b.rack && `Rack ${b.rack}`, b.shelf && `Shelf ${b.shelf}`]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <StatusBadge status={b.status || "active"} />
                  </div>

                  <div className="mt-3 space-y-1.5 border-t border-line pt-3">
                    {!b.items || b.items.length === 0 ? (
                      <p className="text-[11.5px] italic text-ink-3">Empty bin — ready for putaway</p>
                    ) : (
                      b.items.map((it) => (
                        <div
                          key={it.store_item_id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-bg/70 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink">
                              {it.name_override || it.sku}
                            </p>
                            <p className="font-mono text-[10.5px] text-ink-3">{it.sku}</p>
                          </div>
                          <span className="num shrink-0 font-bold text-ink">{it.qty}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs">
                  <span className="font-medium text-ink-2">
                    Total: <strong className="num text-ink">{b.total_qty}</strong> units
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPwBinId(b.id);
                      setPutawayOpen(true);
                    }}
                    className="cursor-pointer font-semibold text-accent hover:underline"
                  >
                    + Putaway here
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
              <tr>
                <th className="px-4 py-3">Date / Time</th>
                <th className="px-4 py-3">Bin / Zone</th>
                <th className="px-4 py-3">Item &amp; SKU</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3">Barcode / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {putaways.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-ink-3">
                    No putaway movements logged yet.
                  </td>
                </tr>
              ) : (
                putaways.map((pw) => (
                  <tr key={pw.id} className="hover:bg-bg/40">
                    <td className="px-4 py-2.5 text-ink-2">
                      {new Date(pw.created_at).toLocaleString("en-IN")}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded bg-accent-soft px-2 py-0.5 font-mono font-semibold text-accent">
                        {pw.bin_code}
                      </span>
                      <span className="ml-1.5 text-[11px] text-ink-3">{pw.zone}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-ink">{pw.item_name || pw.sku}</div>
                      <div className="font-mono text-[11px] text-ink-3">{pw.sku}</div>
                    </td>
                    <td className="num px-4 py-2.5 text-right font-bold text-ink">{pw.qty}</td>
                    <td className="px-4 py-2.5 text-ink-2">
                      {pw.scanned_barcode ? (
                        <span className="mr-2 font-mono text-[11px] text-ink">{pw.scanned_barcode}</span>
                      ) : null}
                      {pw.notes || "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Bin Modal */}
      <Modal
        open={binModalOpen}
        onClose={() => {
          if (!savingBin) setBinModalOpen(false);
        }}
        title="Add Storage Bin / Rack"
        eyebrow="WAREHOUSE TOPOLOGY"
        description="Define a pick-path storage bin inside your warehouse or backroom."
        icon={<MapPin size={16} />}
        tone="brand"
        size="sm"
      >
        <form onSubmit={(e) => void handleCreateBin(e)} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Zone *
              <input
                required
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="e.g. COLD-1, DRY-A"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Bin Code *
              <input
                required
                value={binCode}
                onChange={(e) => setBinCode(e.target.value.toUpperCase())}
                placeholder="e.g. A1-R1-S1"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid gap-3 grid-cols-3">
            <label className="block text-xs font-semibold text-ink">
              Aisle
              <input
                value={aisle}
                onChange={(e) => setAisle(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Rack
              <input
                value={rack}
                onChange={(e) => setRack(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Shelf
              <input
                value={shelf}
                onChange={(e) => setShelf(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setBinModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingBin}>
              {savingBin ? <Loader2 size={14} className="animate-spin" /> : null}
              Create Bin
            </Button>
          </div>
        </form>
      </Modal>

      {/* Putaway Modal */}
      <Modal
        open={putawayOpen}
        onClose={() => {
          if (!savingPutaway) setPutawayOpen(false);
        }}
        title="Record Bin Putaway"
        eyebrow="STOCK PUTAWAY"
        description="Assign received on-hand stock into a warehouse rack/bin location."
        icon={<ArrowDownToLine size={16} />}
        tone="success"
        size="md"
      >
        <form onSubmit={(e) => void handlePostPutaway(e)} className="space-y-3.5">
          <label className="block text-xs font-semibold text-ink">
            Target Bin *
            <select
              required
              value={pwBinId}
              onChange={(e) => setPwBinId(e.target.value)}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Choose target bin...</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bin_code} ({b.zone})
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-semibold text-ink">
            Product SKU *
            <select
              required
              value={pwItemId}
              onChange={(e) => setPwItemId(e.target.value)}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Select item to put away...</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.sku} — {it.name} (On Hand: {it.on_hand})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Putaway Quantity *
              <input
                required
                type="number"
                step="any"
                min="0.001"
                value={pwQty}
                onChange={(e) => setPwQty(e.target.value)}
                placeholder="e.g. 24"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Scanned Barcode (Optional)
              <input
                value={pwBarcode}
                onChange={(e) => setPwBarcode(e.target.value)}
                placeholder="Scan item / case barcode"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <label className="block text-xs font-semibold text-ink">
            Notes
            <input
              value={pwNotes}
              onChange={(e) => setPwNotes(e.target.value)}
              placeholder="GRN reference or pallet note"
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setPutawayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingPutaway}>
              {savingPutaway ? <Loader2 size={14} className="animate-spin" /> : null}
              Post Putaway
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

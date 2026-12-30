"use client";

import { Button, StatusBadge } from "@selfx/ui";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownToLine,
  ArrowRightLeft,
  Barcode,
  Box,
  Check,
  Grid2x2,
  GripHorizontal,
  Layers,
  List,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export interface BinBalanceItem {
  store_item_id: string;
  sku: string;
  name_override?: string | null;
  item_name?: string | null;
  qty: number;
}

export interface BinRow {
  id: string;
  zone: string;
  aisle?: string | null;
  rack?: string | null;
  shelf?: string | null;
  bin_code: string;
  status: string;
  total_qty: number;
  total_units?: number;
  max_capacity_units?: number | null;
  items?: BinBalanceItem[];
}

export type RackStatusKey = "empty" | "stocked" | "near_full" | "full" | "inactive";
export type BinsViewMode = "floor" | "rack" | "list";

export function formatQty(val: number): string {
  if (!Number.isFinite(val)) return "0";
  return Number(val.toFixed(3)).toLocaleString("en-IN");
}

export function getRackStatus(b: BinRow): {
  key: RackStatusKey;
  label: string;
  pct: number | null;
  totalUnits: number;
  cap: number | null;
} {
  const totalUnits = Number(b.total_units ?? b.total_qty ?? 0);
  const cap = b.max_capacity_units && b.max_capacity_units > 0 ? b.max_capacity_units : null;
  const pct = cap ? Math.min(100, Math.round((totalUnits / cap) * 100)) : null;
  const isEmpty = totalUnits <= 0 && (b.items?.length ?? 0) === 0;

  if (b.status === "inactive") {
    return { key: "inactive", label: "Inactive", pct, totalUnits, cap };
  }
  if (isEmpty) {
    return { key: "empty", label: "Empty", pct, totalUnits, cap };
  }
  if (pct !== null && pct >= 95) {
    return { key: "full", label: "Full", pct, totalUnits, cap };
  }
  if (pct !== null && pct >= 75) {
    return { key: "near_full", label: "Near Full", pct, totalUnits, cap };
  }
  return { key: "stocked", label: "Stocked", pct, totalUnits, cap };
}

export interface GhostRackPreview {
  code: string;
  zone: string;
  subtitle?: string;
  batchCount?: number;
}

interface TilePos {
  x: number;
  y: number;
}

const TILE_W = 132;
const TILE_H = 84;
const GAP = 14;
const PAD = 24;
const SNAP = 16;

function snapToGrid(val: number): number {
  return Math.max(PAD, Math.round(val / SNAP) * SNAP);
}

function defaultGridPosition(index: number, cols: number): TilePos {
  const col = index % cols;
  const row = Math.floor(index / cols);
  return {
    x: PAD + col * (TILE_W + GAP),
    y: PAD + row * (TILE_H + GAP),
  };
}

/** Restrained architectural zone accent palettes (emerald -> accent -> teal -> sky) */
const ZONE_PALETTES = [
  {
    enclosure:
      "border-emerald-400/75 bg-emerald-50/35 dark:border-emerald-600/60 dark:bg-emerald-950/15",
    headerPill: "bg-emerald-600 text-white dark:bg-emerald-500",
    tileIdleBorder: "border-emerald-400/80 dark:border-emerald-500/70",
    barFill: "bg-emerald-500",
  },
  {
    enclosure: "border-accent/60 bg-accent-soft/25 dark:border-accent/55 dark:bg-accent-soft/15",
    headerPill: "bg-accent text-accent-ink",
    tileIdleBorder: "border-accent/60 dark:border-accent/70",
    barFill: "bg-accent",
  },
  {
    enclosure: "border-teal-400/75 bg-teal-50/35 dark:border-teal-600/60 dark:bg-teal-950/15",
    headerPill: "bg-teal-600 text-white dark:bg-teal-500",
    tileIdleBorder: "border-teal-400/80 dark:border-teal-500/70",
    barFill: "bg-teal-500",
  },
  {
    enclosure: "border-sky-400/75 bg-sky-50/35 dark:border-sky-600/60 dark:bg-sky-950/15",
    headerPill: "bg-sky-600 text-white dark:bg-sky-500",
    tileIdleBorder: "border-sky-400/80 dark:border-sky-500/70",
    barFill: "bg-sky-500",
  },
] as const;

function occupancySegmentCount(info: ReturnType<typeof getRackStatus>): number {
  if (info.key === "empty" || info.key === "inactive") return 0;
  if (info.pct !== null) {
    if (info.pct >= 90) return 4;
    if (info.pct >= 65) return 3;
    if (info.pct >= 30) return 2;
    return 1;
  }
  return info.totalUnits > 0 ? 2 : 1;
}

function segmentFillClass(statusKey: RackStatusKey): string {
  switch (statusKey) {
    case "full":
      return "bg-rose-500";
    case "near_full":
      return "bg-amber-500";
    case "stocked":
      return "bg-accent";
    case "empty":
    case "inactive":
    default:
      return "bg-emerald-500/40";
  }
}

function statusBadgePillClass(statusKey: RackStatusKey): string {
  switch (statusKey) {
    case "empty":
      return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300";
    case "stocked":
      return "border-accent/25 bg-accent-soft text-accent";
    case "near_full":
      return "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300";
    case "full":
      return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300";
    case "inactive":
    default:
      return "border-line bg-bg text-ink-3";
  }
}

function rackTileSurfaceClass(
  statusKey: RackStatusKey,
  isSelected: boolean,
  zoneFallbackBorder: string,
  showHeatmap: boolean,
): string {
  if (isSelected) {
    return "border-2 border-accent bg-surface ring-4 ring-accent/15 shadow-sm";
  }
  switch (statusKey) {
    case "full":
      return `border-[1.5px] border-rose-400 hover:border-rose-500 dark:border-rose-500/80 ${
        showHeatmap ? "bg-rose-50/75 dark:bg-rose-950/35" : "bg-surface"
      }`;
    case "near_full":
      return `border-[1.5px] border-amber-400 hover:border-amber-500 dark:border-amber-500/80 ${
        showHeatmap ? "bg-amber-50/75 dark:bg-amber-950/35" : "bg-surface"
      }`;
    case "stocked":
      return `border-[1.5px] border-accent/70 hover:border-accent ${
        showHeatmap ? "bg-accent-soft/30" : "bg-surface"
      }`;
    case "inactive":
      return "border-[1.5px] border-dashed border-slate-300 bg-slate-50/80 opacity-75 dark:border-slate-700 dark:bg-slate-900/60";
    case "empty":
    default:
      return `border-[1.5px] ${zoneFallbackBorder} bg-surface hover:border-accent/70`;
  }
}

/** Subtle architectural compass rose in top-left blueprint margin */
function BlueprintCompassRose() {
  return (
    <svg
      aria-hidden="true"
      width="40"
      height="40"
      viewBox="0 0 40 40"
      className="pointer-events-none select-none text-ink-3/55"
    >
      <circle cx="20" cy="20" r="11" fill="none" stroke="currentColor" strokeWidth="0.8" />
      <line x1="20" y1="5" x2="20" y2="35" stroke="currentColor" strokeWidth="0.7" />
      <line x1="5" y1="20" x2="35" y2="20" stroke="currentColor" strokeWidth="0.7" />
      <polygon points="20,7 22.2,17.8 20,16 17.8,17.8" fill="currentColor" />
      <polygon points="20,33 22.2,22.2 20,24 17.8,22.2" fill="none" stroke="currentColor" strokeWidth="0.7" />
      <text
        x="20"
        y="4.5"
        textAnchor="middle"
        fontSize="5"
        fontWeight="700"
        fill="currentColor"
        fontFamily="ui-monospace, monospace"
      >
        N
      </text>
    </svg>
  );
}

export interface RackFloorCanvasProps {
  storeId: string;
  activeZone: string;
  bins: BinRow[];
  allBins: BinRow[];
  allBinsCount: number;
  statusCounts: Record<"all" | RackStatusKey, number>;
  statusFilter: "all" | RackStatusKey;
  onStatusFilterChange: (next: "all" | RackStatusKey) => void;
  viewMode: BinsViewMode;
  editLayout: boolean;
  onExitEditLayout: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  showAisles: boolean;
  showHeatmap: boolean;
  showLabels: boolean;
  showGrid: boolean;
  selectedBinId: string | null;
  inspectorOpen: boolean;
  onCloseInspector: () => void;
  glowingBinIds: Set<string>;
  ghostPreview: GhostRackPreview | null;
  pickOrderMap: Map<string, number>;
  onSelectBin: (bin: BinRow) => void;
  onQuickPutaway: (bin: BinRow) => void;
  onEditBin: (bin: BinRow) => void;
  onMoveBin: (bin: BinRow, item?: BinBalanceItem) => void;
  onPrintLabel: (bin: BinRow) => void;
  onDeleteBin: (bin: BinRow) => void;
  deletingBinId: string | null;
  onOpenAddRack: (presetZone?: string) => void;
  onClearFilters: () => void;
  loading: boolean;
}

export function RackFloorCanvas({
  storeId,
  activeZone,
  bins,
  allBins,
  allBinsCount,
  statusCounts,
  statusFilter,
  onStatusFilterChange,
  viewMode,
  editLayout,
  onExitEditLayout,
  fullscreen,
  onToggleFullscreen,
  showAisles,
  showHeatmap,
  showLabels,
  showGrid,
  selectedBinId,
  inspectorOpen,
  onCloseInspector,
  glowingBinIds,
  ghostPreview,
  pickOrderMap,
  onSelectBin,
  onQuickPutaway,
  onEditBin,
  onMoveBin,
  onPrintLabel,
  onDeleteBin,
  deletingBinId,
  onOpenAddRack,
  onClearFilters,
  loading,
}: RackFloorCanvasProps) {
  const [zoom, setZoom] = useState(1);
  const [customPositions, setCustomPositions] = useState<Record<string, TilePos>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [inspectorItemsExpanded, setInspectorItemsExpanded] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragMetaRef = useRef<{
    binId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const selectedBin = useMemo(
    () => allBins.find((b) => b.id === selectedBinId) ?? null,
    [allBins, selectedBinId],
  );

  // Collapse inline SKU list whenever switching to a different bin
  useEffect(() => {
    setInspectorItemsExpanded(false);
  }, [selectedBinId]);

  const layoutStorageKey = useMemo(
    () => (storeId ? `selfx_rack_floor_v1_${storeId}_${activeZone || "ALL"}` : ""),
    [storeId, activeZone],
  );

  useEffect(() => {
    if (!layoutStorageKey || typeof window === "undefined") {
      setCustomPositions({});
      return;
    }
    try {
      const raw = window.localStorage.getItem(layoutStorageKey);
      if (!raw) {
        setCustomPositions({});
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, TilePos>;
      setCustomPositions(parsed && typeof parsed === "object" ? parsed : {});
    } catch {
      setCustomPositions({});
    }
  }, [layoutStorageKey]);

  const hasCustomLayout = useMemo(
    () => bins.some((b) => Boolean(customPositions[b.id])),
    [bins, customPositions],
  );

  function persistPositions(next: Record<string, TilePos>) {
    setCustomPositions(next);
    if (!layoutStorageKey || typeof window === "undefined") return;
    try {
      if (Object.keys(next).length === 0) {
        window.localStorage.removeItem(layoutStorageKey);
      } else {
        window.localStorage.setItem(layoutStorageKey, JSON.stringify(next));
      }
    } catch {
      // ignore storage quota
    }
  }

  function handleAutoAlignGrid() {
    persistPositions({});
  }

  const autoCols = 5;

  function getPosForBin(b: BinRow, index: number): TilePos {
    return customPositions[b.id] ?? defaultGridPosition(index, autoCols);
  }

  function handleTilePointerDown(e: ReactPointerEvent<HTMLDivElement>, b: BinRow, idx: number) {
    if (!editLayout) return;
    e.preventDefault();
    e.stopPropagation();
    const current = getPosForBin(b, idx);
    dragMetaRef.current = {
      binId: b.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: current.x,
      origY: current.y,
      moved: false,
    };
    setDraggingId(b.id);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleTilePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const meta = dragMetaRef.current;
    if (!meta || !editLayout) return;
    const dx = (e.clientX - meta.startClientX) / zoom;
    const dy = (e.clientY - meta.startClientY) / zoom;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) meta.moved = true;
    const nextX = Math.max(PAD, Math.round(meta.origX + dx));
    const nextY = Math.max(PAD, Math.round(meta.origY + dy));
    setCustomPositions((prev) => ({
      ...prev,
      [meta.binId]: { x: nextX, y: nextY },
    }));
  }

  function handleTilePointerUp(e: ReactPointerEvent<HTMLDivElement>, b: BinRow) {
    const meta = dragMetaRef.current;
    if (!meta) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const dx = (e.clientX - meta.startClientX) / zoom;
    const dy = (e.clientY - meta.startClientY) / zoom;
    const snapped: TilePos = {
      x: snapToGrid(meta.origX + dx),
      y: snapToGrid(meta.origY + dy),
    };
    dragMetaRef.current = null;
    setDraggingId(null);

    if (meta.moved) {
      persistPositions({
        ...customPositions,
        [b.id]: snapped,
      });
    } else {
      onSelectBin(b);
    }
  }

  const useAbsoluteCanvas = editLayout;

  const canvasBounds = useMemo(() => {
    let maxX = 760;
    let maxY = 420;
    bins.forEach((b, idx) => {
      const p = customPositions[b.id] ?? defaultGridPosition(idx, autoCols);
      maxX = Math.max(maxX, p.x + TILE_W + PAD * 2);
      maxY = Math.max(maxY, p.y + TILE_H + PAD * 2);
    });
    if (ghostPreview) {
      const gp = defaultGridPosition(bins.length, autoCols);
      maxX = Math.max(maxX, gp.x + TILE_W + PAD * 2);
      maxY = Math.max(maxY, gp.y + TILE_H + PAD * 2);
    }
    return { width: maxX, height: maxY };
  }, [bins, customPositions, ghostPreview]);

  /** Natural zone sort: letter-coded zones (ZONE-A, ZONE-B, ZONE-C) before numeric suffixes (ZONE-8) */
  function compareZoneNames(a: string, b: string): number {
    const aTail = a.replace(/^ZONE[-_\s]*/i, "");
    const bTail = b.replace(/^ZONE[-_\s]*/i, "");
    const aAlpha = /^[A-Z]/i.test(aTail);
    const bAlpha = /^[A-Z]/i.test(bTail);
    if (aAlpha !== bAlpha) return aAlpha ? -1 : 1;
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  }

  /** Consistent zone index map across all bins so colors never jump when filtering */
  const zonePaletteIndexMap = useMemo(() => {
    const zones = Array.from(new Set(allBins.map((b) => b.zone || "ZONE-A"))).sort(compareZoneNames);
    const map = new Map<string, number>();
    zones.forEach((z, idx) => map.set(z, idx));
    return map;
  }, [allBins]);

  /** Group visible bins by Zone -> Aisle rows for crisp architectural Floor Plan */
  const zoneGroups = useMemo(() => {
    const map = new Map<string, BinRow[]>();
    for (const b of bins) {
      const z = b.zone || "ZONE-A";
      const list = map.get(z);
      if (list) list.push(b);
      else map.set(z, [b]);
    }
    // Include ghost preview's target zone if it's a brand-new zone
    if (ghostPreview?.zone) {
      const gz = ghostPreview.zone.trim().toUpperCase() || "ZONE-A";
      if (!map.has(gz) && (!activeZone || activeZone === gz)) {
        map.set(gz, []);
      }
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => compareZoneNames(a, b))
      .map(([zoneName, zoneBins]) => {
        // Sub-group by explicit aisle if present, otherwise pair cleanly into architectural aisle rows of 2-3
        const hasExplicitAisles = zoneBins.some((b) => Boolean(b.aisle?.trim()));
        const aisleRows: Array<{ label: string; bins: BinRow[] }> = [];

        if (hasExplicitAisles) {
          const byAisle = new Map<string, BinRow[]>();
          for (const b of zoneBins) {
            const key = b.aisle?.trim() ? `Aisle ${b.aisle.trim()}` : "Main Aisle";
            const list = byAisle.get(key);
            if (list) list.push(b);
            else byAisle.set(key, [b]);
          }
          for (const [label, list] of Array.from(byAisle.entries()).sort(([a], [b]) =>
            a.localeCompare(b),
          )) {
            aisleRows.push({ label, bins: list });
          }
        } else {
          const perRow = zoneBins.length > 6 ? 3 : 2;
          for (let i = 0; i < zoneBins.length; i += perRow) {
            const aisleIndex = Math.floor(i / perRow) + 1;
            aisleRows.push({
              label: `Aisle ${String(aisleIndex).padStart(2, "0")}`,
              bins: zoneBins.slice(i, i + perRow),
            });
          }
        }

        const paletteIdx = zonePaletteIndexMap.get(zoneName) ?? 0;
        const palette = ZONE_PALETTES[paletteIdx % ZONE_PALETTES.length];
        return {
          zoneName,
          bins: zoneBins,
          aisleRows,
          palette,
        };
      });
  }, [bins, ghostPreview, activeZone, zonePaletteIndexMap]);

  /** Sibling shelves sharing the same (zone + aisle + rack) as the selected bin for the Inspector shelf elevation */
  const inspectorShelfLevels = useMemo(() => {
    if (!selectedBin) return [];
    const hasRackCoords = Boolean(selectedBin.rack?.trim());
    if (hasRackCoords) {
      const siblings = allBins
        .filter(
          (b) =>
            b.zone === selectedBin.zone &&
            (b.aisle || "") === (selectedBin.aisle || "") &&
            (b.rack || "") === (selectedBin.rack || ""),
        )
        .sort((a, b) => (b.shelf || b.bin_code).localeCompare(a.shelf || a.bin_code));
      if (siblings.length > 1) {
        return siblings.slice(0, 6).map((b) => ({
          kind: "bin" as const,
          bin: b,
          info: getRackStatus(b),
        }));
      }
    }

    // Standalone bin: render a clean 4-level architectural shelf frame highlighting the bin's live shelf level
    const info = getRackStatus(selectedBin);
    const activeLevelIdx = selectedBin.shelf?.trim()
      ? Math.max(0, Math.min(3, 4 - (parseInt(selectedBin.shelf.replace(/\D/g, ""), 10) || 2)))
      : 1;

    return [0, 1, 2, 3].map((slotIdx) => {
      if (slotIdx === activeLevelIdx) {
        return {
          kind: "bin" as const,
          bin: selectedBin,
          info,
        };
      }
      return {
        kind: "placeholder" as const,
        label: `Level ${4 - slotIdx}`,
      };
    });
  }, [selectedBin, allBins]);

  /** Rack View: group visible bins into Zone -> Physical Rack Cabinets */
  const rackViewGroups = useMemo(() => {
    return zoneGroups.map((zg) => {
      const cabinetMap = new Map<string, { title: string; subtitle: string; bins: BinRow[] }>();
      for (const b of zg.bins) {
        const rackKey = b.rack?.trim()
          ? `${b.aisle?.trim() || "MAIN"}__${b.rack.trim()}`
          : b.id;
        const existing = cabinetMap.get(rackKey);
        if (existing) {
          existing.bins.push(b);
        } else {
          cabinetMap.set(rackKey, {
            title: b.rack?.trim() ? `Rack ${b.rack.trim()}` : b.bin_code,
            subtitle: [b.aisle?.trim() ? `Aisle ${b.aisle.trim()}` : null, zg.zoneName]
              .filter(Boolean)
              .join(" · "),
            bins: [b],
          });
        }
      }
      return {
        ...zg,
        cabinets: Array.from(cabinetMap.values()),
      };
    });
  }, [zoneGroups]);

  function renderBlueprintRackTile(
    b: BinRow,
    palette: (typeof ZONE_PALETTES)[number],
    idx: number,
    absolute = false,
  ) {
    const info = getRackStatus(b);
    const isSelected = selectedBinId === b.id && inspectorOpen;
    const isGlowing = glowingBinIds.has(b.id);
    const isDraggingThis = draggingId === b.id;
    const skuCount = b.items?.length ?? 0;
    const filledSegments = occupancySegmentCount(info);
    const fillTone = segmentFillClass(info.key);

    const coordsTip = [
      b.zone,
      b.aisle ? `Aisle ${b.aisle}` : null,
      b.rack ? `Rack ${b.rack}` : null,
      b.shelf ? `Shelf ${b.shelf}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const styleProp = absolute
      ? {
          position: "absolute" as const,
          left: getPosForBin(b, idx).x,
          top: getPosForBin(b, idx).y,
          width: TILE_W,
          height: TILE_H,
          zIndex: isDraggingThis ? 30 : isSelected ? 22 : isGlowing ? 20 : 10,
        }
      : undefined;

    return (
      <motion.div
        key={b.id}
        layout={!absolute}
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: isDraggingThis ? 1.03 : 1, opacity: 1 }}
        exit={{ scale: 0.94, opacity: 0 }}
        whileHover={editLayout ? undefined : { y: -1.5 }}
        whileTap={editLayout ? undefined : { scale: 0.985 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        style={styleProp}
        onPointerDown={(e) => handleTilePointerDown(e, b, idx)}
        onPointerMove={handleTilePointerMove}
        onPointerUp={(e) => handleTilePointerUp(e, b)}
        onClick={() => {
          if (!editLayout) onSelectBin(b);
        }}
        title={`${b.bin_code} — ${coordsTip}`}
        className={`relative flex select-none flex-col items-center justify-center rounded-xl px-2 py-2 text-center transition-colors ${
          absolute ? "" : "min-h-[76px] w-full min-w-0"
        } ${editLayout ? "cursor-grab active:cursor-grabbing touch-none" : "cursor-pointer"} ${rackTileSurfaceClass(
          info.key,
          isSelected,
          palette.tileIdleBorder,
          showHeatmap,
        )}`}
      >
        {/* Pure Border-Only Luminous SVG Trace when newly created / updated */}
        {isGlowing ? (
          <svg
            aria-hidden="true"
            viewBox="0 0 120 76"
            preserveAspectRatio="none"
            className="pointer-events-none absolute -inset-[2px] h-[calc(100%+4px)] w-[calc(100%+4px)] overflow-visible"
          >
            <rect
              x="1"
              y="1"
              width="118"
              height="74"
              rx="11.5"
              ry="11.5"
              fill="none"
              strokeWidth="2"
              className="selfx-rack-border-bloom"
            />
            <rect
              x="1"
              y="1"
              width="118"
              height="74"
              rx="11.5"
              ry="11.5"
              fill="none"
              strokeWidth="2.25"
              pathLength={100}
              strokeDasharray="22 78"
              strokeLinecap="round"
              className="selfx-rack-border-beam"
            />
          </svg>
        ) : null}

        {editLayout ? (
          <span className="absolute right-1.5 top-1 text-ink-3/80">
            <GripHorizontal size={11} />
          </span>
        ) : null}

        {/* Clean Selected Indicator Callout */}
        {isSelected && !editLayout ? (
          <span className="pointer-events-none absolute -top-2.5 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-accent/30 bg-surface px-2 py-0.5 text-[9px] font-semibold tracking-tight text-accent shadow-xs">
            Selected
          </span>
        ) : null}

        {/* Rack Code */}
        <span className="max-w-full truncate font-mono text-[12.5px] font-bold tracking-tight text-ink">
          {b.bin_code}
        </span>

        {/* Compact Stock Label */}
        {showLabels ? (
          <span className="mt-0.5 max-w-full truncate text-[10px] font-medium tabular-nums text-ink-3">
            {info.key === "empty"
              ? info.cap
                ? `Empty · 0/${formatQty(info.cap)}`
                : "Empty"
              : info.key === "inactive"
                ? "Inactive"
                : `${formatQty(info.totalUnits)} pcs · ${skuCount} ${skuCount === 1 ? "SKU" : "SKUs"}`}
          </span>
        ) : null}

        {/* 4-Slot Micro Shelf Occupancy Heatmap Bar */}
        {showHeatmap ? (
          <div className="mt-1.5 grid w-full max-w-[92px] grid-cols-4 gap-1" aria-hidden="true">
            {[0, 1, 2, 3].map((slot) => {
              const filled = slot < filledSegments;
              return (
                <span
                  key={slot}
                  className={`h-1.5 rounded-full transition-colors ${
                    filled
                      ? fillTone
                      : info.key === "empty"
                        ? "bg-emerald-500/20 dark:bg-emerald-500/15"
                        : "bg-line/80"
                  }`}
                />
              );
            })}
          </div>
        ) : null}
      </motion.div>
    );
  }

  function renderDockedInspector() {
    if (!inspectorOpen || !selectedBin) return null;
    const info = getRackStatus(selectedBin);
    const pickNum = pickOrderMap.get(selectedBin.id) ?? 1;
    const skuCount = selectedBin.items?.length ?? 0;
    const locationParts = [
      selectedBin.zone,
      selectedBin.aisle ? `Aisle ${selectedBin.aisle}` : null,
      selectedBin.rack ? `Rack ${selectedBin.rack}` : null,
      selectedBin.shelf ? `Shelf ${selectedBin.shelf}` : null,
    ].filter(Boolean);
    const utilDisplay =
      info.pct !== null
        ? `${info.pct}%`
        : info.key === "empty"
          ? "0%"
          : info.key === "inactive"
            ? "Inactive"
            : "Stocked";

    return (
      <motion.aside
        key="docked-rack-inspector"
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 24 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="fixed inset-y-4 right-4 z-40 flex w-[calc(100vw-2rem)] max-w-[320px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl lg:static lg:inset-auto lg:z-10 lg:w-[308px] lg:shrink-0 lg:shadow-sm"
      >
        {/* Inspector Header */}
        <div className="flex items-start justify-between gap-2 border-b border-line px-4 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-ink">
              Rack Inspector: <span className="font-mono">{selectedBin.bin_code}</span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${statusBadgePillClass(
                  info.key,
                )}`}
              >
                {info.label} · {selectedBin.zone}
              </span>
              <span className="rounded-md bg-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-3">
                Pick #{pickNum}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseInspector}
            aria-label="Close rack inspector"
            className="cursor-pointer rounded-lg p-1 text-ink-3 transition hover:bg-bg hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        {/* Inspector Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Architectural Multi-Shelf Elevation Diagram */}
          <div className="rounded-xl border border-line bg-bg/50 p-3">
            <div className="border-x-[3px] border-slate-300/90 px-2 py-1 dark:border-slate-600">
              <div className="space-y-1.5">
                {inspectorShelfLevels.map((lvl, idx) => {
                  if (lvl.kind === "placeholder") {
                    return (
                      <div
                        key={`empty-lvl-${idx}`}
                        className="flex h-8 items-center justify-between rounded-md border border-line/80 bg-surface/80 px-2.5 text-[10.5px] text-ink-3"
                      >
                        <span>Empty</span>
                        <span className="font-mono text-[9.5px] opacity-65">{lvl.label}</span>
                      </div>
                    );
                  }

                  const isCurrent = lvl.bin.id === selectedBin.id;
                  const lvlSkuCount = lvl.bin.items?.length ?? 0;
                  const barPct =
                    lvl.info.pct !== null
                      ? Math.max(8, lvl.info.pct)
                      : lvl.info.key === "empty"
                        ? 0
                        : 48;

                  return (
                    <button
                      key={lvl.bin.id}
                      type="button"
                      onClick={() => onSelectBin(lvl.bin)}
                      className={`flex w-full cursor-pointer flex-col gap-1 rounded-md border px-2.5 py-1.5 text-left transition ${
                        isCurrent
                          ? "border-accent bg-accent-soft/45 shadow-2xs"
                          : "border-line bg-surface hover:border-accent/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="truncate font-semibold text-ink">
                          {lvl.info.key === "empty"
                            ? `${lvl.bin.bin_code} · Empty`
                            : `${lvl.info.label} · ${formatQty(lvl.info.totalUnits)} pcs · ${lvlSkuCount} ${
                                lvlSkuCount === 1 ? "SKU" : "SKUs"
                              }`}
                        </span>
                        {lvl.info.pct !== null ? (
                          <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-ink-2">
                            {lvl.info.pct}%
                          </span>
                        ) : null}
                      </div>
                      {lvl.info.key !== "empty" ? (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/70">
                          <div
                            className={`h-full rounded-full transition-all ${segmentFillClass(lvl.info.key)}`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Clean Key-Value Architectural Metadata Table */}
          <dl className="space-y-2 border-y border-line/70 py-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-3">Capacity</dt>
              <dd className="num font-mono font-semibold text-ink">
                {info.cap
                  ? `${formatQty(info.totalUnits)} / ${formatQty(info.cap)} (${info.pct}%)`
                  : `${formatQty(info.totalUnits)} Units`}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-3">SKUs</dt>
              <dd className="num font-mono font-semibold text-ink">
                {skuCount} {skuCount === 1 ? "SKU" : "SKUs"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-3">Zone / Bay</dt>
              <dd className="truncate font-mono font-semibold text-ink">
                {locationParts.join(" · ")}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-ink-3">Utilization</dt>
              <dd className="num font-mono font-semibold text-ink">{utilDisplay}</dd>
            </div>
          </dl>

          {/* Expandable Stored Bin Items List */}
          <AnimatePresence initial={false}>
            {inspectorItemsExpanded ? (
              <motion.div
                key="inspector-items-list"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-ink">Stored Items</span>
                    <button
                      type="button"
                      onClick={() => onQuickPutaway(selectedBin)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                    >
                      <Plus size={11} />
                      Putaway
                    </button>
                  </div>
                  {!selectedBin.items || selectedBin.items.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-ink-3">
                      No items placed in this rack yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {selectedBin.items.map((it) => (
                        <div
                          key={it.store_item_id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">
                              {it.name_override || it.item_name || it.sku}
                            </p>
                            <p className="font-mono text-[10px] text-ink-3">{it.sku}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="rounded bg-bg px-1.5 py-0.5 font-mono font-semibold text-ink">
                              {formatQty(it.qty)}
                            </span>
                            {allBinsCount > 1 ? (
                              <button
                                type="button"
                                title="Transfer item to another rack"
                                onClick={() => onMoveBin(selectedBin, it)}
                                className="cursor-pointer rounded border border-line bg-bg p-1 text-ink-2 transition hover:border-accent hover:text-accent"
                              >
                                <ArrowRightLeft size={11} />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Clean Stacked Action Buttons (Exact Reference Rhythm) */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                if (skuCount === 0) {
                  onQuickPutaway(selectedBin);
                } else {
                  setInspectorItemsExpanded((prev) => !prev);
                }
              }}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/50 hover:text-accent"
            >
              {skuCount === 0 ? (
                <>
                  <ArrowDownToLine size={13} />
                  <span>Assign Stock (Putaway)</span>
                </>
              ) : (
                <>
                  <List size={13} />
                  <span>{inspectorItemsExpanded ? "Hide Bin Items" : `View Bin Items (${skuCount})`}</span>
                </>
              )}
            </button>

            {skuCount > 0 ? (
              <button
                type="button"
                onClick={() => onQuickPutaway(selectedBin)}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-accent/30 bg-accent-soft/50 px-3 text-xs font-semibold text-accent transition hover:bg-accent-soft"
              >
                <ArrowDownToLine size={13} />
                <span>Add Stock to Rack</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onEditBin(selectedBin)}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/50 hover:text-accent"
            >
              <Pencil size={13} />
              <span>Edit Rack Details</span>
            </button>

            <button
              type="button"
              disabled={skuCount === 0 || allBinsCount <= 1}
              onClick={() => onMoveBin(selectedBin)}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/50 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ArrowRightLeft size={13} />
              <span>Transfer Stock</span>
            </button>

            <button
              type="button"
              onClick={() => onPrintLabel(selectedBin)}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink shadow-2xs transition hover:border-accent/50 hover:text-accent"
            >
              <Barcode size={13} />
              <span>Print Rack Barcode</span>
            </button>

            {info.key === "empty" ? (
              <button
                type="button"
                disabled={deletingBinId === selectedBin.id}
                onClick={() => onDeleteBin(selectedBin)}
                className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[11.5px] font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              >
                <Trash2 size={12} />
                <span>Delete Empty Rack</span>
              </button>
            ) : null}
          </div>
        </div>
      </motion.aside>
    );
  }

  const scaleDenominator = Math.max(25, Math.round(50 / zoom));

  return (
    <div className="flex flex-1 flex-col">
      {/* Edit Layout Helper Bar (Shown ONLY when Pencil icon is active) */}
      <AnimatePresence>
        {editLayout && viewMode === "floor" ? (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden border-b border-line bg-accent-soft/35"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
              <div className="flex items-center gap-2 text-ink">
                <Pencil size={13} className="text-accent" />
                <span className="font-semibold">Custom Floor Arrangement:</span>
                <span className="text-ink-2">
                  Drag any rack tile to place it freely on the blueprint grid.
                </span>
              </div>
              <div className="flex items-center gap-2">
                {hasCustomLayout ? (
                  <button
                    type="button"
                    onClick={handleAutoAlignGrid}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink-2 transition hover:border-accent hover:text-accent"
                  >
                    <Grid2x2 size={12} />
                    Reset Positions
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onExitEditLayout}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink transition hover:opacity-95"
                >
                  <Check size={12} />
                  Done
                </button>
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* MAIN WORKSPACE BODY */}
      {loading ? (
        <div className="flex min-h-[460px] flex-col items-center justify-center gap-2.5 p-10 text-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
          <p className="text-xs text-ink-3">Loading warehouse floor plan...</p>
        </div>
      ) : viewMode === "list" ? (
        /* VIEW 3: CLEAN TABLE VIEW */
        <div className="flex flex-1 overflow-hidden">
          <div className="max-h-[560px] flex-1 overflow-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-line bg-bg text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-4 py-2.5">Rack / Bin</th>
                  <th className="px-4 py-2.5">Zone &amp; Location</th>
                  <th className="px-4 py-2.5">Stored Items</th>
                  <th className="px-4 py-2.5 text-right">Qty / Cap</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {bins.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-ink-3">
                      No racks match the current filter.
                    </td>
                  </tr>
                ) : (
                  bins.map((b) => {
                    const info = getRackStatus(b);
                    const hasItems = (b.items?.length ?? 0) > 0;
                    return (
                      <tr
                        key={b.id}
                        onClick={() => onSelectBin(b)}
                        className={`cursor-pointer transition ${
                          selectedBinId === b.id && inspectorOpen
                            ? "bg-accent-soft/40"
                            : "hover:bg-bg/70"
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-3">
                              #{pickOrderMap.get(b.id) ?? 1}
                            </span>
                            <span className="font-mono font-semibold text-ink">{b.bin_code}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-ink-2">
                          {[b.zone, b.aisle, b.rack, b.shelf].filter(Boolean).join(" · ")}
                        </td>
                        <td className="px-4 py-2.5">
                          {!hasItems ? (
                            <span className="text-ink-3">Empty</span>
                          ) : (
                            <span className="text-ink">
                              {(b.items ?? [])
                                .slice(0, 2)
                                .map(
                                  (it) =>
                                    `${it.name_override || it.item_name || it.sku} (${formatQty(it.qty)})`,
                                )
                                .join(", ")}
                              {(b.items?.length ?? 0) > 2 ? ` +${(b.items?.length ?? 0) - 2} more` : ""}
                            </span>
                          )}
                        </td>
                        <td className="num px-4 py-2.5 text-right font-mono font-semibold text-ink">
                          {info.cap
                            ? `${formatQty(info.totalUnits)} / ${formatQty(info.cap)}`
                            : `${formatQty(info.totalUnits)} pcs`}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge
                            status={
                              info.key === "inactive"
                                ? "inactive"
                                : info.key === "empty"
                                  ? "draft"
                                  : "active"
                            }
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="Assign stock"
                              onClick={() => onQuickPutaway(b)}
                              className="cursor-pointer rounded-lg border border-line bg-bg p-1.5 text-ink-2 transition hover:border-accent hover:text-accent"
                            >
                              <Plus size={12} />
                            </button>
                            {hasItems ? (
                              <button
                                type="button"
                                title="Move stock"
                                onClick={() => onMoveBin(b)}
                                className="cursor-pointer rounded-lg border border-line bg-bg p-1.5 text-ink-2 transition hover:border-accent hover:text-accent"
                              >
                                <ArrowRightLeft size={12} />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              title="Edit rack"
                              onClick={() => onEditBin(b)}
                              className="cursor-pointer rounded-lg border border-line bg-bg p-1.5 text-ink-2 transition hover:border-accent hover:text-accent"
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              title="Print label"
                              onClick={() => onPrintLabel(b)}
                              className="cursor-pointer rounded-lg border border-line bg-bg p-1.5 text-ink-2 transition hover:border-accent hover:text-accent"
                            >
                              <Printer size={12} />
                            </button>
                            <button
                              type="button"
                              title="Delete rack"
                              disabled={deletingBinId === b.id}
                              onClick={() => onDeleteBin(b)}
                              className="cursor-pointer rounded-lg border border-line bg-bg p-1.5 text-ink-2 transition hover:border-rose-400 hover:text-rose-600 disabled:opacity-45"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <AnimatePresence>{renderDockedInspector()}</AnimatePresence>
        </div>
      ) : viewMode === "rack" ? (
        /* VIEW 2: ARCHITECTURAL RACK ELEVATION VIEW */
        <div
          className={`relative flex flex-1 gap-4 p-4 ${
            showGrid ? "selfx-blueprint-grid" : "bg-bg/40"
          } ${fullscreen ? "min-h-[calc(100vh-240px)]" : "min-h-[480px]"}`}
        >
          <div className="min-w-0 flex-1 overflow-auto">
            {allBinsCount === 0 ? (
              <div className="flex min-h-[440px] flex-col items-center justify-center px-6 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400/70 bg-emerald-50/40 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
                  <Layers size={22} />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-ink">No racks configured yet</h3>
                <p className="mt-1 max-w-sm text-xs text-ink-3">
                  Create racks and shelf bays to visualize physical shelf stacks across each zone.
                </p>
                <Button size="sm" className="mt-4" onClick={() => onOpenAddRack()}>
                  <Plus size={14} />
                  Add First Rack
                </Button>
              </div>
            ) : rackViewGroups.length === 0 ? (
              <div className="flex min-h-[440px] flex-col items-center justify-center px-6 text-center">
                <Box className="h-8 w-8 text-ink-3" />
                <p className="mt-3 text-sm font-semibold text-ink">No racks match this filter</p>
                <Button size="sm" variant="secondary" className="mt-3" onClick={onClearFilters}>
                  Show All Racks
                </Button>
              </div>
            ) : (
              <div className="space-y-5">
                {rackViewGroups.map((zg) => (
                  <section
                    key={zg.zoneName}
                    className={`rounded-2xl border-[1.5px] border-dashed p-4 ${zg.palette.enclosure}`}
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold tracking-tight ${zg.palette.headerPill}`}
                      >
                        {zg.zoneName} · {zg.bins.length} {zg.bins.length === 1 ? "Rack" : "Racks"}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenAddRack(zg.zoneName)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink-2 transition hover:border-accent hover:text-accent"
                      >
                        <Plus size={11} />
                        Add in {zg.zoneName}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                      {zg.cabinets.map((cab, cIdx) => (
                        <div
                          key={`${zg.zoneName}-${cab.title}-${cIdx}`}
                          className="rounded-xl border border-line bg-surface p-3 shadow-2xs"
                        >
                          <div className="mb-2.5 flex items-center justify-between border-b border-line/70 pb-2">
                            <span className="font-mono text-xs font-bold text-ink">{cab.title}</span>
                            <span className="text-[10.5px] text-ink-3">{cab.subtitle}</span>
                          </div>
                          <div className="border-x-[3px] border-slate-300/90 px-2 py-1 dark:border-slate-600">
                            <div className="space-y-1.5">
                              {cab.bins.map((b) => {
                                const info = getRackStatus(b);
                                const isSel = selectedBinId === b.id && inspectorOpen;
                                const isGlow = glowingBinIds.has(b.id);
                                const skuCount = b.items?.length ?? 0;
                                const barPct =
                                  info.pct !== null
                                    ? Math.max(8, info.pct)
                                    : info.key === "empty"
                                      ? 0
                                      : 45;
                                return (
                                  <button
                                    key={b.id}
                                    type="button"
                                    onClick={() => onSelectBin(b)}
                                    className={`relative flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition ${
                                      isSel
                                        ? "border-accent bg-accent-soft/40 ring-2 ring-accent/15"
                                        : "border-line bg-bg/50 hover:border-accent/60 hover:bg-surface"
                                    }`}
                                  >
                                    {isGlow ? (
                                      <svg
                                        aria-hidden="true"
                                        viewBox="0 0 240 48"
                                        preserveAspectRatio="none"
                                        className="pointer-events-none absolute -inset-[2px] h-[calc(100%+4px)] w-[calc(100%+4px)] overflow-visible"
                                      >
                                        <rect
                                          x="1"
                                          y="1"
                                          width="238"
                                          height="46"
                                          rx="8"
                                          ry="8"
                                          fill="none"
                                          strokeWidth="2"
                                          className="selfx-rack-border-bloom"
                                        />
                                        <rect
                                          x="1"
                                          y="1"
                                          width="238"
                                          height="46"
                                          rx="8"
                                          ry="8"
                                          fill="none"
                                          strokeWidth="2.25"
                                          pathLength={100}
                                          strokeDasharray="22 78"
                                          strokeLinecap="round"
                                          className="selfx-rack-border-beam"
                                        />
                                      </svg>
                                    ) : null}
                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                      <span className="font-mono font-bold text-ink">
                                        {b.bin_code}
                                        {b.shelf ? (
                                          <span className="ml-1.5 font-normal text-ink-3">
                                            ({b.shelf})
                                          </span>
                                        ) : null}
                                      </span>
                                      <span className="font-mono text-[10.5px] font-semibold text-ink-2">
                                        {info.key === "empty"
                                          ? "Empty"
                                          : `${formatQty(info.totalUnits)} pcs · ${skuCount} SKU`}
                                      </span>
                                    </div>
                                    {showHeatmap && info.key !== "empty" ? (
                                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/70">
                                        <div
                                          className={`h-full rounded-full ${segmentFillClass(info.key)}`}
                                          style={{ width: `${barPct}%` }}
                                        />
                                      </div>
                                    ) : null}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
          <AnimatePresence>{renderDockedInspector()}</AnimatePresence>
        </div>
      ) : (
        /* VIEW 1 (DEFAULT): ARCHITECTURAL 2D FLOOR PLAN BLUEPRINT */
        <div
          className={`relative flex flex-1 gap-4 p-4 ${
            showGrid ? "selfx-blueprint-grid" : "bg-bg/40"
          } ${fullscreen ? "min-h-[calc(100vh-240px)]" : "min-h-[480px]"}`}
        >
          {/* Scrollable Zoomable Blueprint Stage */}
          <div ref={canvasRef} className="relative min-w-0 flex-1 overflow-auto">
            {allBinsCount === 0 && !ghostPreview ? (
              <div className="flex min-h-[440px] flex-col items-center justify-center px-6 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-dashed border-emerald-400/70 bg-emerald-50/40 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400">
                  <Plus size={24} />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-ink">No racks or bins added yet</h3>
                <p className="mt-1 max-w-sm text-xs text-ink-3">
                  Add your first rack or storage bin (e.g. A1, B1) to build your architectural 2D warehouse floor plan.
                </p>
                <Button size="sm" className="mt-4" onClick={() => onOpenAddRack()}>
                  <Plus size={14} />
                  Add First Rack
                </Button>
              </div>
            ) : bins.length === 0 && !ghostPreview ? (
              <div className="flex min-h-[440px] flex-col items-center justify-center px-6 text-center">
                <Box className="h-8 w-8 text-ink-3" />
                <p className="mt-3 text-sm font-semibold text-ink">No racks match this filter</p>
                <p className="mt-1 text-xs text-ink-3">
                  Switch zone or status filter, or add a new rack to this zone.
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={onClearFilters}>
                    Show All
                  </Button>
                  <Button size="sm" onClick={() => onOpenAddRack(activeZone || undefined)}>
                    <Plus size={14} /> Add Rack
                  </Button>
                </div>
              </div>
            ) : useAbsoluteCanvas ? (
              /* EDIT LAYOUT MODE: Drag-to-Arrange Free Blueprint Grid */
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  width: `${canvasBounds.width}px`,
                  minHeight: `${canvasBounds.height}px`,
                }}
                className="relative rounded-2xl border-2 border-slate-300/80 bg-surface/60 dark:border-slate-700"
              >
                <AnimatePresence mode="popLayout">
                  {bins.map((b, idx) => {
                    const pIdx = zonePaletteIndexMap.get(b.zone || "ZONE-A") ?? 0;
                    return renderBlueprintRackTile(
                      b,
                      ZONE_PALETTES[pIdx % ZONE_PALETTES.length],
                      idx,
                      true,
                    );
                  })}
                </AnimatePresence>
              </div>
            ) : (
              /* ARCHITECTURAL ZONE-ENCLOSED 2D FLOOR PLAN */
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: "top left",
                  width: `${100 / zoom}%`,
                }}
                className="relative px-4 pb-8 pt-5 sm:px-7"
              >
                {/* Top-Left Compass Rose */}
                <div className="pointer-events-none absolute left-1 top-1 hidden sm:block">
                  <BlueprintCompassRose />
                </div>

                {/* Top X Dimension Axis Ruler */}
                <div
                  aria-hidden="true"
                  className="mb-2 ml-4 mr-4 hidden items-center gap-2 text-[10px] font-mono text-ink-3/70 sm:flex"
                >
                  <span className="h-2 w-px bg-line" />
                  <span className="h-px flex-1 bg-line" />
                  <span className="px-1 uppercase tracking-widest">X</span>
                  <span className="h-px flex-1 bg-line" />
                  <span className="h-2 w-px bg-line" />
                </div>

                <div className="flex items-stretch gap-2">
                  {/* Left Y Dimension Axis Ruler */}
                  <div
                    aria-hidden="true"
                    className="hidden flex-col items-center justify-center gap-2 py-2 text-[10px] font-mono text-ink-3/70 sm:flex"
                  >
                    <span className="h-px w-2 bg-line" />
                    <span className="w-px flex-1 bg-line" />
                    <span className="py-1 uppercase">Y</span>
                    <span className="w-px flex-1 bg-line" />
                    <span className="h-px w-2 bg-line" />
                  </div>

                  {/* Architectural Double-Wall Warehouse Shell */}
                  <div className="relative flex-1 rounded-xl border-2 border-slate-300/90 bg-surface/75 p-1 shadow-2xs dark:border-slate-700 dark:bg-surface/60">
                    <div className="rounded-lg border border-line/80 bg-surface/80 p-3.5 sm:p-4">
                      {/* Horizontal / Responsive Zone Enclosures Separated by Aisle Corridors */}
                      <div className="flex flex-wrap items-stretch gap-3.5">
                        {zoneGroups.map((zg, zIdx) => {
                          const ghostMatchesZone =
                            Boolean(ghostPreview) &&
                            (ghostPreview?.zone.trim().toUpperCase() || "ZONE-A") === zg.zoneName;

                          return (
                            <div key={zg.zoneName} className="contents">
                              {/* Vertical Corridor Label Between Adjacent Zones when Show Aisles is ON */}
                              {showAisles && zIdx > 0 ? (
                                <div
                                  aria-hidden="true"
                                  className="hidden w-5 shrink-0 flex-col items-center justify-center xl:flex"
                                >
                                  <span
                                    className="whitespace-nowrap font-mono text-[10px] font-medium tracking-wider text-ink-3/75"
                                    style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
                                  >
                                    Aisle {String(zIdx + 1).padStart(2, "0")}
                                  </span>
                                </div>
                              ) : null}

                              {/* Zone Dashed Architectural Bay — proportional width, zero tile overflow */}
                              <div
                                style={{
                                  flexGrow: Math.min(3, Math.max(1, Math.ceil(zg.bins.length / 4))),
                                  flexBasis: `${Math.min(380, Math.max(230, zg.bins.length > 6 ? 340 : 250))}px`,
                                }}
                                className={`flex min-w-0 flex-col rounded-xl border-[1.5px] border-dashed p-3.5 transition-colors ${zg.palette.enclosure}`}
                              >
                                {/* Zone Top-Left Header Pill */}
                                <div className="mb-3 flex items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex items-center rounded-md px-2.5 py-0.5 font-mono text-[10.5px] font-bold tracking-tight shadow-2xs ${zg.palette.headerPill}`}
                                  >
                                    {zg.zoneName} · {zg.bins.length}{" "}
                                    {zg.bins.length === 1 ? "Rack" : "Racks"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onOpenAddRack(zg.zoneName)}
                                    title={`Add rack in ${zg.zoneName}`}
                                    className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-line/80 bg-surface/90 text-ink-3 transition hover:border-accent hover:text-accent"
                                  >
                                    <Plus size={12} />
                                  </button>
                                </div>

                                {/* Aisle-Grouped Rack Grid Inside Zone */}
                                <div className="flex flex-1 flex-col gap-3">
                                  {zg.aisleRows.map((row, rowIdx) => (
                                    <div key={`${zg.zoneName}-${row.label}-${rowIdx}`} className="space-y-2">
                                      {showAisles ? (
                                        <div className="flex items-center gap-2">
                                          <span className="h-px flex-1 bg-line/70" />
                                          <span className="font-mono text-[9.5px] font-medium text-ink-3">
                                            {row.label}
                                          </span>
                                          <span className="h-px flex-1 bg-line/70" />
                                        </div>
                                      ) : null}

                                      <div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2.5">
                                        <AnimatePresence mode="popLayout">
                                          {row.bins.map((b, bIdx) =>
                                            renderBlueprintRackTile(b, zg.palette, bIdx, false),
                                          )}
                                        </AnimatePresence>
                                      </div>
                                    </div>
                                  ))}

                                  {/* Live Ghost Preview Tile Inside Its Exact Target Zone */}
                                  <AnimatePresence>
                                    {ghostMatchesZone && ghostPreview ? (
                                      <motion.div
                                        key="ghost-rack-preview"
                                        initial={{ scale: 0.94, opacity: 0 }}
                                        animate={{ scale: 1, opacity: 1 }}
                                        exit={{ scale: 0.94, opacity: 0 }}
                                        transition={{ duration: 0.2 }}
                                        className="selfx-rack-ghost-pulse mt-1 flex min-h-[74px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent-soft/45 px-3 py-2 text-center"
                                      >
                                        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-accent">
                                          {ghostPreview.batchCount && ghostPreview.batchCount > 1
                                            ? `+${ghostPreview.batchCount} Racks`
                                            : "New Rack Preview"}
                                        </span>
                                        <span className="mt-1 font-mono text-xs font-bold text-ink">
                                          {ghostPreview.code || "NEW"}
                                        </span>
                                        <span className="text-[10px] text-ink-3">
                                          {ghostPreview.subtitle || ghostPreview.zone}
                                        </span>
                                      </motion.div>
                                    ) : null}
                                  </AnimatePresence>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Subtle Architectural Loading Bay Doorway Cutout on Bottom Wall */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-[3px] left-1/2 flex -translate-x-1/2 items-center gap-2 bg-surface px-4 py-0.5"
                    >
                      <span className="h-2 w-px bg-slate-400 dark:bg-slate-600" />
                      <span className="font-mono text-[9.5px] font-medium uppercase tracking-widest text-ink-3">
                        Main Loading Bay
                      </span>
                      <span className="h-2 w-px bg-slate-400 dark:bg-slate-600" />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Mobile Backdrop when Docked Inspector is open on < lg */}
          <AnimatePresence>
            {inspectorOpen && selectedBin ? (
              <motion.div
                key="inspector-mobile-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={onCloseInspector}
                className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[1px] lg:hidden"
              />
            ) : null}
          </AnimatePresence>

          {/* Docked Architectural Rack Inspector Panel (Right Edge) */}
          <AnimatePresence>{renderDockedInspector()}</AnimatePresence>
        </div>
      )}

      {/* BOTTOM ARCHITECTURAL FOOTER BAR (Zoom + Scale Ruler + Interactive Status Legend) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2.5 text-[11.5px] text-ink-2">
        {/* Left: Zoom Controls + Scale Indicator */}
        <div className="flex flex-wrap items-center gap-2.5">
          {viewMode === "floor" ? (
            <>
              <div className="inline-flex items-center gap-0.5 rounded-xl border border-line bg-bg/70 px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(2))))}
                  aria-label="Zoom out"
                  title="Zoom out"
                  className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-lg text-ink-2 transition hover:bg-surface hover:text-ink"
                >
                  <Minus size={12} />
                </button>
                <span className="min-w-[40px] text-center font-mono text-[11px] font-semibold tabular-nums text-ink">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                  aria-label="Zoom in"
                  title="Zoom in"
                  className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-lg text-ink-2 transition hover:bg-surface hover:text-ink"
                >
                  <Plus size={12} />
                </button>
                <span className="mx-0.5 h-3.5 w-px bg-line" />
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  aria-label="Reset zoom"
                  title="Reset zoom (100%)"
                  className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-lg text-ink-2 transition hover:bg-surface hover:text-ink"
                >
                  <RotateCcw size={11} />
                </button>
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
                  title={fullscreen ? "Exit fullscreen" : "Expand fullscreen"}
                  className="inline-flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-lg text-ink-2 transition hover:bg-surface hover:text-ink"
                >
                  {fullscreen ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                </button>
              </div>

              <div
                aria-hidden="true"
                className="hidden items-center gap-2 rounded-xl border border-line bg-bg/50 px-2.5 py-1 font-mono text-[10px] text-ink-3 sm:inline-flex"
              >
                <span className="inline-block h-px w-8 bg-ink-3/60" />
                <span>1:{scaleDenominator} · 5m</span>
              </div>
            </>
          ) : (
            <span className="text-[11px] text-ink-3">
              Click any rack to open the architectural inspector
            </span>
          )}
        </div>

        {/* Right: Interactive Status Legend with Live Counts */}
        <div className="flex flex-wrap items-center gap-3.5">
          {(
            [
              { key: "empty", label: "Empty", dot: "bg-emerald-500" },
              { key: "stocked", label: "Stocked", dot: "bg-accent" },
              { key: "near_full", label: "Near Full", dot: "bg-amber-500" },
              { key: "full", label: "Full", dot: "bg-rose-500" },
            ] as const
          ).map((item) => {
            const active = statusFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onStatusFilterChange(active ? "all" : item.key)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 transition ${
                  active ? "bg-accent-soft font-semibold text-ink" : "hover:text-ink"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${item.dot}`} />
                <span>
                  {item.label} <span className="font-mono text-ink-3">({statusCounts[item.key]})</span>
                </span>
              </button>
            );
          })}
          <span className="inline-flex items-center gap-1.5 text-ink-3">
            <span className="h-2 w-2 rounded-full ring-2 ring-accent ring-offset-1 ring-offset-surface bg-accent" />
            <span>Selected</span>
          </span>
        </div>
      </div>
    </div>
  );
}

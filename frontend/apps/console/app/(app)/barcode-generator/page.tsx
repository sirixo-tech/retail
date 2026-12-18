"use client";

import { formatInr } from "@selfx/types";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Layers,
  Package,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Sliders,
  Store,
  Tag,
  Trash2,
  Usb,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type ItemOption = {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  mrp_paise?: number;
  selling_price_paise: number;
  unit?: string;
};

type PrintItem = ItemOption & {
  copies: number;
};

// ISO/IEC 15417 Code-128B Symbol Pattern Table (Values 0..106)
const CODE128_PATTERNS: readonly string[] = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232","2331112"
];

function generateValidEan13(): string {
  // GS1 restricted-circulation prefix 25-29 for internal retail items (20-22 reserved for scales; NEVER use 890!)
  const prefixes = ["25", "26", "27", "28", "29"];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)] ?? "25";
  const base = prefix + String(Math.floor(1000000000 + Math.random() * 9000000000)).slice(0, 10);
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(base[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return base + String(check);
}

// Scanner-decodable ISO/IEC 15417 Code-128B SVG renderer
export function renderCode128Svg(rawCode: string, _width = 160, height = 45) {
  const code = (rawCode || "000000").trim();
  const codes: number[] = [104]; // Start Code B
  let checksum = 104;

  for (let i = 0; i < code.length; i++) {
    const ascii = code.charCodeAt(i);
    const val = ascii >= 32 && ascii <= 126 ? ascii - 32 : 16; // fallback to '0'
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  const bars: { x: number; w: number }[] = [];
  let curX = 10; // Quiet zone (10 modules)

  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym] ?? CODE128_PATTERNS[0]!;
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push({ x: curX, w });
      }
      curX += w;
    }
  }
  curX += 10; // Trailing quiet zone

  return (
    <svg viewBox={`0 0 ${curX} ${height}`} className="w-full h-full" preserveAspectRatio="none">
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={2} width={b.w} height={height - 4} fill="#000000" />
      ))}
    </svg>
  );
}

export default function BarcodeGeneratorPage() {
  const [items, setItems] = useState<ItemOption[]>([]);
  const [selectedItems, setSelectedItems] = useState<PrintItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  // Label Configuration (synchronized with /products & /products/labels via selfx-label-settings-v1)
  const [labelSize, setLabelSize] = useState<"50x25" | "38x25" | "100x50" | "a4_24">("50x25");
  const [storeName, setStoreName] = useState("");
  const [showStoreName, setShowStoreName] = useState(true);
  const [showMrp, setShowMrp] = useState(true);
  const [showDiscount, setShowDiscount] = useState(true);
  const [showPackedDate, setShowPackedDate] = useState(false);
  const [showFssai, setShowFssai] = useState(false);
  const [fssaiNo, setFssaiNo] = useState("");
  const [defaultCopies, setDefaultCopies] = useState(1);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [directPrinting, setDirectPrinting] = useState(false);
  const [usbStatus, setUsbStatus] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("selfx-label-settings-v1");
      if (raw) {
        const parsed = JSON.parse(raw) as {
          labelSize?: "50x25" | "38x25" | "100x50" | "a4_24";
          showStoreName?: boolean;
          showPrice?: boolean;
          copies?: number;
        };
        if (parsed.labelSize && ["50x25", "38x25", "100x50", "a4_24"].includes(parsed.labelSize)) {
          setLabelSize(parsed.labelSize);
        }
        if (typeof parsed.showStoreName === "boolean") setShowStoreName(parsed.showStoreName);
        if (typeof parsed.showPrice === "boolean") setShowMrp(parsed.showPrice);
        if (typeof parsed.copies === "number" && parsed.copies >= 1) {
          setDefaultCopies(Math.min(99, Math.max(1, Math.round(parsed.copies))));
        }
      }
    } catch {}
    setSettingsLoaded(true);
  }, []);

  useEffect(() => {
    if (!settingsLoaded) return;
    try {
      const prevRaw = window.localStorage.getItem("selfx-label-settings-v1");
      const prev = prevRaw ? (JSON.parse(prevRaw) as Record<string, unknown>) : {};
      window.localStorage.setItem(
        "selfx-label-settings-v1",
        JSON.stringify({
          ...prev,
          labelSize,
          showStoreName,
          showPrice: showMrp,
          copies: defaultCopies,
        }),
      );
    } catch {}
  }, [settingsLoaded, labelSize, showStoreName, showMrp, defaultCopies]);

  useEffect(() => {
    async function loadCatalog() {
      try {
        let storeId: string | null = null;
        let tenantStoreName = "";

        // 1. Fetch current staff session to get active store ID and store name
        try {
          const meRes = await fetch("/api/v1/auth/staff/me", {
            credentials: "include",
            headers: { Accept: "application/json" },
          });
          if (meRes.ok) {
            const meJson = (await meRes.json()) as {
              data?: {
                store?: { id: string; name?: string };
                tenant?: { name?: string };
              };
            };
            storeId = meJson.data?.store?.id || null;
            if (meJson.data?.store?.name) {
              tenantStoreName = meJson.data.store.name;
              setStoreName(tenantStoreName);
            } else if (meJson.data?.tenant?.name) {
              tenantStoreName = meJson.data.tenant.name;
              setStoreName(tenantStoreName);
            }
          }
        } catch {
          // continue with store lookup fallback
        }

        let loadedItems: ItemOption[] = [];

        // 2. Fetch products & statutory FSSAI for this store
        if (storeId) {
          fetch(`/api/v1/stores/${storeId}/receipt`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((rBody) => {
              const foundFssai =
                rBody?.data?.printer_settings?.headerFssai ||
                rBody?.data?.tenant_settings?.fssai ||
                "";
              if (foundFssai) setFssaiNo(String(foundFssai));
            })
            .catch(() => {});
          try {
            const res = await fetch(`/api/v1/stores/${storeId}/items`, {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            if (res.ok) {
              const body = (await res.json()) as {
                data?: Array<{
                  id: string;
                  name?: string;
                  sku?: string;
                  barcode?: string;
                  selling_price_paise?: number;
                  mrp_paise?: number;
                  unit?: string;
                }>;
              };
              const raw = Array.isArray(body.data) ? body.data : [];
              if (raw.length > 0) {
                loadedItems = raw.map((it) => ({
                  id: String(it.id),
                  name: String(it.name || "Product"),
                  sku: String(it.sku || `SKU-${it.id}`),
                  barcode: String(
                    it.barcode ||
                      it.sku ||
                      `25${String(it.id).replace(/\D/g, "").slice(0, 10).padEnd(10, "0")}0`,
                  ),
                  mrp_paise: Number(
                    it.mrp_paise ||
                      (it.selling_price_paise ? Math.round(it.selling_price_paise * 1.15) : 10000),
                  ),
                  selling_price_paise: Number(it.selling_price_paise || 8500),
                  unit: String(it.unit || "1 Pc"),
                }));
              }
            }
          } catch {
            // fallback
          }
        }

        // 3. Fallback to master catalog products if store items empty
        if (loadedItems.length === 0) {
          try {
            const catRes = await fetch("/api/v1/catalog/products", {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
            if (catRes.ok) {
              const body = (await catRes.json()) as {
                data?: Array<{
                  id: string;
                  name?: string;
                  sku?: string;
                  barcode?: string;
                  selling_price_paise?: number;
                  mrp_paise?: number;
                }>;
              };
              const raw = Array.isArray(body.data) ? body.data : [];
              if (raw.length > 0) {
                loadedItems = raw.map((it) => ({
                  id: String(it.id),
                  name: String(it.name || "Master Product"),
                  sku: String(it.sku || `SKU-${it.id}`),
                  barcode: String(
                    it.barcode ||
                      it.sku ||
                      `25${String(it.id).replace(/\D/g, "").slice(0, 10).padEnd(10, "0")}0`,
                  ),
                  mrp_paise: Number(it.mrp_paise || 12000),
                  selling_price_paise: Number(it.selling_price_paise || 9900),
                  unit: "1 Pc",
                }));
              }
            }
          } catch {
            // fallback
          }
        }

        setItems(loadedItems);
        setSelectedItems(loadedItems.slice(0, 4).map((it) => ({ ...it, copies: 1 })));
      } catch (err) {
        console.error("Barcode generator failed to initialize items:", err);
      } finally {
        setLoading(false);
      }
    }

    void loadCatalog();
  }, []);

  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (it) => it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q) || it.barcode?.includes(q),
    );
  }, [items, searchQuery]);

  function addItemToPrint(item: ItemOption) {
    setSelectedItems((prev) => {
      const idx = prev.findIndex((p) => p.id === item.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx]!, copies: copy[idx]!.copies + 1 };
        return copy;
      }
      return [...prev, { ...item, copies: defaultCopies }];
    });
  }

  function updateCopies(id: string, copies: number) {
    setSelectedItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, copies: Math.max(1, copies) } : it)),
    );
  }

  function removeItem(id: string) {
    setSelectedItems((prev) => prev.filter((it) => it.id !== id));
  }

  async function saveBarcodeToProduct(itemId: string, generateNew = false) {
    const target = selectedItems.find((it) => it.id === itemId) || items.find((it) => it.id === itemId);
    if (!target) return;
    const nextCode = generateNew ? generateValidEan13() : (target.barcode || target.sku || generateValidEan13());

    setSelectedItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, sku: nextCode, barcode: nextCode } : it))
    );
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, sku: nextCode, barcode: nextCode } : it))
    );

    if (!itemId.startsWith("item-")) {
      try {
        const xsrf = decodeURIComponent(
          document.cookie
            .split("; ")
            .find((r) => r.startsWith("XSRF-TOKEN="))
            ?.slice("XSRF-TOKEN=".length) ?? ""
        );
        const res = await fetch(`/api/v1/catalog/own/products/${itemId}`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrf,
          },
          body: JSON.stringify({ sku: nextCode }),
        });
        if (res.ok) {
          setUsbStatus(`Saved barcode ${nextCode} to "${target.name}" in Store Catalog (scannable on POS).`);
        }
      } catch {
        // ignore
      }
    } else {
      setUsbStatus(`Generated EAN-13 barcode ${nextCode} for "${target.name}".`);
    }
  }

  const totalLabels = useMemo(() => {
    return selectedItems.reduce((acc, it) => acc + it.copies, 0);
  }, [selectedItems]);

  // Standard Print Trigger
  function handlePrint() {
    window.print();
  }

  // WebUSB Direct Thermal Printing (ESC/POS GS k 73 Code-128 + GS V 66 3 cut)
  async function handleDirectUsbPrint() {
    if (typeof navigator === "undefined" || !("usb" in navigator)) {
      setUsbStatus("WebUSB is not supported in this browser. Please use Chrome/Edge or standard print.");
      return;
    }
    setDirectPrinting(true);
    setUsbStatus("Searching for connected USB thermal printer...");
    try {
      const device = await (navigator as any).usb.requestDevice({ filters: [] });
      await device.open();
      if (device.configuration === null) {
        await device.selectConfiguration(1);
      }
      await device.claimInterface(0);

      const outEndpoint =
        device.configuration?.interfaces?.[0]?.alternate?.endpoints?.find(
          (ep: any) => ep.direction === "out",
        )?.endpointNumber || 1;

      const encoder = new TextEncoder();
      const chunks: Uint8Array[] = [];
      const pushBytes = (...bytes: number[]) => chunks.push(new Uint8Array(bytes));
      const pushText = (str: string) => chunks.push(encoder.encode(str));

      const todayLabel = new Date().toLocaleDateString("en-IN");

      for (const item of selectedItems) {
        const barcodeVal = String(item.barcode || item.sku || "000000")
          .replace(/[^\x20-\x7e]/g, "")
          .slice(0, 32);
        const barcodeData = encoder.encode(barcodeVal);
        const hasMrpDiscount = Boolean(item.mrp_paise && item.mrp_paise > item.selling_price_paise);

        for (let i = 0; i < item.copies; i++) {
          // ESC @ (Initialize) + ESC a 1 (Center align)
          pushBytes(0x1b, 0x40, 0x1b, 0x61, 0x01);

          if (showStoreName && storeName.trim()) {
            pushBytes(0x1b, 0x45, 0x01); // Bold ON
            pushText(`${storeName.trim().toUpperCase()}\n`);
            pushBytes(0x1b, 0x45, 0x00); // Bold OFF
          }

          // Product title
          pushBytes(0x1b, 0x45, 0x01);
          pushText(`${item.name.slice(0, 32)}\n`);
          pushBytes(0x1b, 0x45, 0x00);

          // Real ESC/POS Code-128 barcode: GS h 56, GS w 2, GS H 2 (HRI below), GS k 73 n {B <data>
          pushBytes(0x1d, 0x68, 56);
          pushBytes(0x1d, 0x77, 2);
          pushBytes(0x1d, 0x48, 2);
          pushBytes(0x1d, 0x6b, 73, barcodeData.length + 2, 0x7b, 0x42);
          chunks.push(barcodeData);
          pushText("\n");

          // Price / MRP / Savings line
          const priceParts: string[] = [];
          if (showMrp && hasMrpDiscount) {
            priceParts.push(`MRP Rs.${(item.mrp_paise! / 100).toFixed(2)}`);
          }
          priceParts.push(`OUR Rs.${(item.selling_price_paise / 100).toFixed(2)}`);
          if (showDiscount && hasMrpDiscount) {
            priceParts.push(`SAVE Rs.${((item.mrp_paise! - item.selling_price_paise) / 100).toFixed(2)}`);
          }
          pushBytes(0x1b, 0x45, 0x01);
          pushText(`${priceParts.join(" | ")}\n`);
          pushBytes(0x1b, 0x45, 0x00);

          // Optional Packed Date / FSSAI footer
          const footerParts: string[] = [];
          if (showPackedDate) footerParts.push(`PKD: ${todayLabel}`);
          if (showFssai && fssaiNo.trim()) footerParts.push(`FSSAI: ${fssaiNo.trim()}`);
          if (footerParts.length > 0) {
            pushText(`${footerParts.join(" | ")}\n`);
          }

          // Feed + GS V 66 3 (Partial cut after feeding 3 units)
          pushText("\n\n");
          pushBytes(0x1d, 0x56, 66, 3);
        }
      }

      const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
      const stream = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        stream.set(chunk, offset);
        offset += chunk.length;
      }

      await device.transferOut(outEndpoint, stream);
      await device.close();
      setUsbStatus(`Sent ${totalLabels} ESC/POS Code-128 label(s) to USB thermal printer!`);
    } catch (err: unknown) {
      setUsbStatus(`USB Connection Note: ${String(err)}`);
    } finally {
      setDirectPrinting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Dynamic @page CSS injected for continuous thermal roll label printing */}
      <style jsx global>{`
        @media print {
          @page {
            size: ${labelSize === "50x25"
              ? "50mm 25mm"
              : labelSize === "38x25"
              ? "38mm 25mm"
              : labelSize === "100x50"
              ? "100mm 50mm"
              : "A4 portrait"};
            margin: ${labelSize === "a4_24" ? "6mm" : "0"};
          }
          body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }
          nav,
          header,
          aside,
          button,
          .no-print {
            display: none !important;
          }
          .print-label-container {
            display: block !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .thermal-label-page {
            page-break-after: always !important;
            break-after: page !important;
            width: ${labelSize === "50x25"
              ? "50mm"
              : labelSize === "38x25"
              ? "38mm"
              : labelSize === "100x50"
              ? "100mm"
              : "65mm"} !important;
            height: ${labelSize === "50x25"
              ? "25mm"
              : labelSize === "38x25"
              ? "25mm"
              : labelSize === "100x50"
              ? "50mm"
              : "35mm"} !important;
            box-sizing: border-box !important;
            margin: 0 !important;
            overflow: hidden !important;
          }
        }
      `}</style>

      {/* Top Header Row matching /branches & /staff */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between no-print">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <QrCode size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">
              Barcode &amp; label studio
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              Generate GS1 EAN-13 &amp; Code-128 thermal stickers and print directly via WebUSB or browser print layout.
            </p>

            {/* Inline Summary Pill Badges */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <Package size={12} className="text-muted" />
                {selectedItems.length} selected
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Printer size={12} />
                {totalLabels} {totalLabels === 1 ? "label" : "labels"} queued
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/25 bg-accent-soft px-2.5 py-1 text-[12px] font-medium text-accent-strong">
                <Sliders size={12} />
                Size: {labelSize}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-muted shadow-2xs">
                <Tag size={12} />
                {items.length} catalog items
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/products"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <ArrowLeft size={14} className="text-muted" />
            Products
          </Link>
          <button
            type="button"
            onClick={handleDirectUsbPrint}
            disabled={directPrinting || totalLabels === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted disabled:opacity-50 cursor-pointer"
          >
            <Usb className="size-3.5 text-accent" />
            Direct WebUSB
          </button>

          <button
            type="button"
            disabled={totalLabels === 0}
            onClick={handlePrint}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Printer size={15} />
            Print {totalLabels} {totalLabels === 1 ? "Label" : "Labels"}
          </button>
        </div>
      </div>

      {usbStatus && (
        <div className="rounded-2xl border border-line bg-accent-soft px-4 py-2.5 text-[13px] font-medium text-accent no-print flex items-center justify-between">
          <span>{usbStatus}</span>
          <button
            type="button"
            onClick={() => setUsbStatus(null)}
            className="cursor-pointer opacity-75 hover:opacity-100"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* Main Studio Workspace: Left Controls (1 col) + Right Live WYSIWYG Sheet (2 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 no-print">
        {/* LEFT COLUMN: Controls & Product Selection */}
        <div className="lg:col-span-5 space-y-5">
          {/* Label Presets & Sizing Card */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
              <Sliders className="size-4 text-accent" />
              <span>Label Format &amp; Printer Preset</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: "50x25", name: "50mm × 25mm", note: "Standard 2\" Thermal Roll" },
                { id: "38x25", name: "38mm × 25mm", note: "Compact Jewelry / FMCG" },
                { id: "100x50", name: "100mm × 50mm", note: "Shipping & Carton Label" },
                { id: "a4_24", name: "A4 (24-up: 3×8)", note: "Standard Sheet Sticker" },
              ].map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setLabelSize(fmt.id as "50x25" | "38x25" | "100x50" | "a4_24")}
                  className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                    labelSize === fmt.id
                      ? "border-accent bg-accent-soft/70 ring-1 ring-accent"
                      : "border-line bg-surface hover:bg-surface-muted/60"
                  }`}
                >
                  <p className="text-[12.5px] font-semibold text-ink">{fmt.name}</p>
                  <p className="text-[11px] text-muted mt-0.5">{fmt.note}</p>
                </button>
              ))}
            </div>

            {/* Custom Content Toggles */}
            <div className="border-t border-line pt-3.5 space-y-3 text-[12.5px]">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">Store Name Header</span>
                <input
                  type="checkbox"
                  checked={showStoreName}
                  onChange={(e) => setShowStoreName(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              {showStoreName && (
                <input
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="Store header text"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              )}

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">MRP &amp; Selling Price</span>
                <input
                  type="checkbox"
                  checked={showMrp}
                  onChange={(e) => setShowMrp(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">&quot;SAVE ₹XX&quot; Badge</span>
                <input
                  type="checkbox"
                  checked={showDiscount}
                  onChange={(e) => setShowDiscount(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">Packed Date</span>
                <input
                  type="checkbox"
                  checked={showPackedDate}
                  onChange={(e) => setShowPackedDate(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-semibold text-ink">FSSAI / Tax License</span>
                <input
                  type="checkbox"
                  checked={showFssai}
                  onChange={(e) => setShowFssai(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)] cursor-pointer"
                />
              </label>

              {showFssai && (
                <input
                  type="text"
                  value={fssaiNo}
                  onChange={(e) => setFssaiNo(e.target.value)}
                  placeholder="FSSAI license number"
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12.5px] font-mono text-ink outline-none focus:border-accent"
                />
              )}
            </div>
          </div>

          {/* Product Queue Card */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                <Package className="size-4 text-emerald-600 dark:text-emerald-400" />
                <span>Selected Items ({selectedItems.length})</span>
              </div>
              {selectedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedItems([])}
                  className="text-[12px] font-semibold text-rose-600 hover:underline cursor-pointer dark:text-rose-400"
                >
                  Clear All
                </button>
              )}
            </div>

            {/* Selected Queue List */}
            <div className="max-h-56 overflow-y-auto divide-y divide-line pr-1">
              {selectedItems.map((item) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-[12.5px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink truncate">{item.name}</p>
                    <p className="font-mono text-[11px] text-muted">
                      {item.barcode || item.sku} · {formatInr(item.selling_price_paise)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void saveBarcodeToProduct(item.id, true)}
                      title="Generate new valid GS1 EAN-13 & save to product record"
                      className="rounded-lg border border-line bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent hover:opacity-85 cursor-pointer"
                    >
                      New EAN-13 &amp; Save
                    </button>
                    <span className="text-[11px] text-muted">Copies:</span>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={item.copies}
                      onChange={(e) => updateCopies(item.id, Number(e.target.value))}
                      className="h-8 w-14 rounded-lg border border-line bg-surface px-1.5 text-center font-semibold text-[12.5px] text-ink outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {selectedItems.length === 0 && (
                <div className="py-6 text-center text-[12.5px] text-muted space-y-2.5">
                  <p>No items in queue. Search and add products below.</p>
                  {items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedItems(items.slice(0, 4).map((it) => ({ ...it, copies: 1 })))}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface-muted px-3 text-[12px] font-medium text-ink hover:bg-surface cursor-pointer"
                    >
                      <Plus className="size-3.5 text-accent" />
                      Add first 4 store products
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Catalog Search & Add */}
            <div className="border-t border-line pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-muted">Store Catalog ({items.length})</span>
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedItems(
                        items.map((it) => {
                          const existing = selectedItems.find((p) => p.id === it.id);
                          return existing || { ...it, copies: 1 };
                        }),
                      )
                    }
                    className="font-semibold text-accent hover:opacity-85 cursor-pointer"
                  >
                    + Add All ({items.length})
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search catalog products..."
                  className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              <div className="max-h-48 overflow-y-auto divide-y divide-line rounded-xl border border-line bg-surface-muted/35">
                {loading ? (
                  <p className="p-4 text-center text-[12.5px] text-muted">Loading store products…</p>
                ) : filteredItems.length === 0 ? (
                  <div className="p-4 text-center text-[12.5px] text-muted space-y-1.5">
                    <p>{items.length === 0 ? "No products in this store yet." : "No matching products found."}</p>
                    {items.length === 0 ? (
                      <Link href="/products/create" className="inline-block font-semibold text-accent hover:underline">
                        + Add your first product
                      </Link>
                    ) : null}
                  </div>
                ) : (
                  filteredItems.slice(0, 10).map((it) => {
                    const inQueue = selectedItems.some((p) => p.id === it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => addItemToPrint(it)}
                        className="flex w-full items-center justify-between px-3 py-2.5 text-left text-[12.5px] transition hover:bg-surface-muted cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <span className="block truncate font-semibold text-ink">{it.name}</span>
                          <span className="block font-mono text-[11px] text-muted">
                            {it.barcode || it.sku} · {formatInr(it.selling_price_paise)}
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 shrink-0 rounded-lg border border-line bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                          {inQueue ? "Add copy" : "+ Add"}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Real-Time WYSIWYG Print Preview Sheet */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-muted uppercase tracking-wider">
              <QrCode className="size-4 text-accent" />
              <span>Real-Time Label Preview ({totalLabels} Stickers)</span>
            </div>
            <span className="rounded-lg border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted shadow-2xs">
              Format: {labelSize}
            </span>
          </div>

          <div className="rounded-2xl border border-line bg-surface-muted/50 p-6 shadow-2xs min-h-[500px] overflow-y-auto">
            {selectedItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center">
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-sm mb-3 text-accent">
                  <QrCode className="size-8" />
                </div>
                <h3 className="text-[15px] font-semibold text-ink">No items selected in queue</h3>
                <p className="text-[12.5px] text-muted max-w-sm mt-1">
                  Select products from the store catalog on the left to generate real-time thermal sticker previews, or click below to populate the queue.
                </p>
                <button
                  type="button"
                  onClick={() => setSelectedItems(items.slice(0, 4).map((it) => ({ ...it, copies: 1 })))}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 transition cursor-pointer"
                >
                  <Plus className="size-4" />
                  Load Products to Queue
                </button>
              </div>
            ) : (
              /* Grid Preview Container */
              <div
                className={`grid gap-4 ${
                  labelSize === "a4_24"
                    ? "grid-cols-3 max-w-2xl mx-auto bg-white p-6 shadow-md rounded-xl"
                    : labelSize === "100x50"
                    ? "grid-cols-1 sm:grid-cols-2 max-w-xl mx-auto"
                    : "grid-cols-1 sm:grid-cols-2 md:grid-cols-3"
                }`}
              >
              {selectedItems.flatMap((item) =>
                Array.from({ length: item.copies }).map((_, idx) => (
                  <div
                    key={`${item.id}-${idx}`}
                    className="flex flex-col items-center justify-between rounded-xl border border-slate-300 bg-white p-3 text-center shadow-xs transition hover:border-accent select-none"
                    style={{
                      minHeight: labelSize === "100x50" ? "180px" : "130px",
                    }}
                  >
                    {/* Header: Store Name */}
                    {showStoreName && (
                      <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-700">
                        {storeName}
                      </p>
                    )}

                    {/* Product Title */}
                    <p className="mt-1 line-clamp-2 text-xs font-semibold text-slate-900 leading-tight">
                      {item.name}
                    </p>

                    {/* Vector Barcode */}
                    <div className="my-1.5 w-full max-w-[150px] h-8 flex items-center justify-center">
                      {renderCode128Svg(item.barcode || item.sku, 150, 36)}
                    </div>

                    {/* Human Readable SKU Digits */}
                    <p className="font-mono text-[10px] font-semibold tracking-[0.25em] text-slate-700 leading-none">
                      {item.barcode || item.sku}
                    </p>

                    {/* Price Line with Discount Badge */}
                    <div className="mt-1.5 flex items-center justify-center gap-2">
                      {showMrp && item.mrp_paise && item.mrp_paise > item.selling_price_paise && (
                        <span className="text-[11px] text-slate-400 line-through">
                          MRP {formatInr(item.mrp_paise)}
                        </span>
                      )}
                      <span className="text-xs font-semibold text-slate-900">
                        OUR: {formatInr(item.selling_price_paise)}
                      </span>
                      {showDiscount && item.mrp_paise && item.mrp_paise > item.selling_price_paise && (
                        <span className="rounded bg-emerald-50 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 border border-emerald-200">
                          SAVE {formatInr(item.mrp_paise - item.selling_price_paise)}
                        </span>
                      )}
                    </div>

                    {/* Optional Footer: Packed Date or FSSAI */}
                    {(showPackedDate || showFssai) && (
                      <div className="mt-1 text-[9px] text-slate-500 flex items-center gap-2">
                        {showPackedDate && <span>Pkd: {new Date().toLocaleDateString("en-IN")}</span>}
                        {showFssai && <span>{fssaiNo}</span>}
                      </div>
                    )}
                  </div>
                )),
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      {/* PRINT-ONLY DOM CONTAINER FOR THERMAL ROLL OUTPUT */}
      <div className="hidden print-label-container">
        {selectedItems.flatMap((item) =>
          Array.from({ length: item.copies }).map((_, idx) => (
            <div
              key={`print-${item.id}-${idx}`}
              className="thermal-label-page flex flex-col items-center justify-between p-2 text-center"
              style={{
                fontFamily: "monospace, sans-serif",
                color: "#000000",
              }}
            >
              {showStoreName && (
                <div style={{ fontSize: "9px", fontWeight: "bold", textTransform: "uppercase" }}>
                  {storeName}
                </div>
              )}
              <div style={{ fontSize: "10px", fontWeight: "bold", lineHeight: "1.1", margin: "2px 0" }}>
                {item.name}
              </div>
              <div style={{ width: "90%", height: "24px", margin: "1px 0" }}>
                {renderCode128Svg(item.barcode || item.sku, 140, 24)}
              </div>
              <div style={{ fontSize: "9px", letterSpacing: "2px", fontWeight: "bold" }}>
                {item.barcode || item.sku}
              </div>
              <div style={{ fontSize: "10px", fontWeight: "bold", marginTop: "2px", display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", flexWrap: "wrap" }}>
                {showMrp && item.mrp_paise && item.mrp_paise > item.selling_price_paise ? (
                  <span style={{ textDecoration: "line-through", fontWeight: "normal", fontSize: "9px" }}>
                    MRP {formatInr(item.mrp_paise)}
                  </span>
                ) : null}
                <span>OUR: {formatInr(item.selling_price_paise)}</span>
                {showDiscount && item.mrp_paise && item.mrp_paise > item.selling_price_paise ? (
                  <span style={{ fontSize: "8.5px", border: "1px solid #000", padding: "0 2px" }}>
                    SAVE {formatInr(item.mrp_paise - item.selling_price_paise)}
                  </span>
                ) : null}
              </div>
              {(showPackedDate || (showFssai && fssaiNo.trim())) ? (
                <div style={{ fontSize: "7.5px", marginTop: "1px", display: "flex", gap: "6px", justifyContent: "center" }}>
                  {showPackedDate ? <span>Pkd: {new Date().toLocaleDateString("en-IN")}</span> : null}
                  {showFssai && fssaiNo.trim() ? <span>FSSAI: {fssaiNo.trim()}</span> : null}
                </div>
              ) : null}
            </div>
          )),
        )}
      </div>
    </div>
  );
}

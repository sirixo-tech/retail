"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Button, PageHeader, notify, useUnsavedChanges } from "@selfx/ui";
import { ArrowLeft, Plus, Ruler, Save, Trash2, Upload, X } from "lucide-react";

type SizeGuide = {
  id: string;
  name: string;
  image_url: string | null;
  columns: string[];
  rows: string[][];
  is_active: boolean;
};

const TEMPLATES: Record<string, { name: string; columns: string[]; rows: string[][] }> = {
  shoes: {
    name: "Shoes",
    columns: ["EU", "UK", "US women", "US men", "Foot length (cm)"],
    rows: [
      ["38", "5", "7.5", "6", "24.1"],
      ["39", "6", "8.5", "7", "24.8"],
      ["40", "6.5", "9", "7.5", "25.4"],
      ["41", "7.5", "10", "8.5", "26.0"],
      ["42", "8", "10.5", "9", "26.7"],
      ["43", "9", "11.5", "10", "27.3"],
      ["44", "10", "12.5", "11", "27.9"],
    ],
  },
  mens: {
    name: "Men's clothing",
    columns: ["Size", "Chest (cm)", "Waist (cm)", "Jeans waist (in)"],
    rows: [
      ["S", "91-96", "76-81", "30"],
      ["M", "97-102", "82-87", "32"],
      ["L", "103-108", "88-93", "34"],
      ["XL", "109-114", "94-99", "36"],
      ["XXL", "115-122", "100-107", "38"],
    ],
  },
  womens: {
    name: "Women's clothing",
    columns: ["Size", "UK", "EU", "US", "Bust (cm)", "Waist (cm)", "Hips (cm)"],
    rows: [
      ["XS", "6", "34", "2", "80-84", "62-66", "88-92"],
      ["S", "8", "36", "4", "85-89", "67-71", "93-97"],
      ["M", "10", "38", "6", "90-94", "72-76", "98-102"],
      ["L", "12", "40", "8", "95-100", "77-82", "103-108"],
      ["XL", "14", "42", "10", "101-106", "83-88", "109-114"],
    ],
  },
  kids: {
    name: "Kids clothing",
    columns: ["Size", "Age", "Height (cm)", "Chest (cm)"],
    rows: [
      ["2-3Y", "2-3 yrs", "92-98", "53"],
      ["4-5Y", "4-5 yrs", "104-110", "57"],
      ["6-7Y", "6-7 yrs", "116-122", "61"],
      ["8-9Y", "8-9 yrs", "128-134", "66"],
      ["10-11Y", "10-11 yrs", "140-146", "72"],
    ],
  },
};

function getXsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function SizeGuideEditorPage({ guideId }: { guideId?: string }) {
  const router = useRouter();
  const isEdit = Boolean(guideId);

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [name, setName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [columns, setColumns] = useState<string[]>(["Size", "Chest (cm)", "Waist (cm)"]);
  const [rows, setRows] = useState<string[][]>([
    ["S", "91-96", "76-81"],
    ["M", "97-102", "82-87"],
    ["L", "103-108", "88-93"],
  ]);
  const [isActive, setIsActive] = useState(true);

  useUnsavedChanges(dirty, "Size Guides");

  useEffect(() => {
    if (!guideId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/v1/catalog/own/size-guides", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const json = await res.json();
        const found = (json.data as SizeGuide[] | undefined)?.find((g) => g.id === guideId);
        if (!cancelled && found) {
          setName(found.name);
          setImageUrl(found.image_url ?? "");
          setColumns(found.columns?.length ? found.columns : ["Size"]);
          setRows(found.rows?.length ? found.rows : [[""]]);
          setIsActive(Boolean(found.is_active));
        } else if (!cancelled) {
          notify.error("Size guide not found.");
        }
      } catch {
        notify.error("Failed to load size guide.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [guideId]);

  function applyTemplate(key: string) {
    const tpl = TEMPLATES[key];
    if (!tpl) return;
    setName((prev) => prev.trim() || tpl.name);
    setColumns([...tpl.columns]);
    setRows(tpl.rows.map((r) => [...r]));
    setDirty(true);
  }

  function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageUrl(reader.result);
        setDirty(true);
      }
    };
    reader.readAsDataURL(file);
  }

  function addColumn() {
    setColumns((prev) => [...prev, `Col ${prev.length + 1}`]);
    setRows((prev) => prev.map((r) => [...r, ""]));
    setDirty(true);
  }

  function removeColumn(colIdx: number) {
    if (columns.length <= 1) return;
    setColumns((prev) => prev.filter((_, i) => i !== colIdx));
    setRows((prev) => prev.map((r) => r.filter((_, i) => i !== colIdx)));
    setDirty(true);
  }

  function addRow() {
    setRows((prev) => [...prev, columns.map(() => "")]);
    setDirty(true);
  }

  function removeRow(rowIdx: number) {
    setRows((prev) => prev.filter((_, i) => i !== rowIdx));
    setDirty(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      notify.error("Size guide name is required.");
      return;
    }
    setSaving(true);
    try {
      const url = isEdit ? `/api/v1/catalog/own/size-guides/${guideId}` : "/api/v1/catalog/own/size-guides";
      const method = isEdit ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrf(),
        },
        body: JSON.stringify({
          name: name.trim(),
          image_url: imageUrl.trim() || null,
          columns: columns.map((c) => c.trim()).filter(Boolean),
          rows,
          is_active: isActive,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error(json?.error?.message ?? "Failed to save size guide.");
        return;
      }
      setDirty(false);
      notify.success(isEdit ? "Size guide updated." : "Size guide created.");
      router.push("/products/size-guides");
    } catch {
      notify.error("Network error while saving size guide.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 pb-24">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Link href="/products/size-guides" className="inline-flex items-center gap-1.5 font-medium text-muted hover:text-ink">
          <ArrowLeft size={14} />
          Size Guides
        </Link>
        <span>/</span>
        <span className="font-medium text-ink">{isEdit ? "Edit Size Guide" : "New Size Guide"}</span>
      </div>

      <PageHeader
        icon={<Ruler size={20} />}
        title={isEdit ? "Edit Size Guide" : "Create Size Guide"}
        description="Define measurement tables and reference diagrams displayed to shoppers on fashion product pages."
        chips={[
          { label: `${columns.length} columns`, tone: "neutral" },
          { label: `${rows.length} rows`, tone: "info" },
          { label: isActive ? "Active" : "Inactive", tone: isActive ? "success" : "neutral" },
        ]}
        actions={
          <Link
            href="/products/size-guides"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            <ArrowLeft size={14} />
            Back to Size Guides
          </Link>
        }
      />

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-xs text-muted">
          Loading size guide...
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-ink">Basics &amp; Quick Presets</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {Object.entries(TEMPLATES).map(([key, tpl]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyTemplate(key)}
                    className="rounded-lg border border-line bg-surface-muted px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-accent hover:text-accent cursor-pointer"
                  >
                    + {tpl.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Size Guide Name <span className="text-danger">*</span>
                <input
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="e.g. Men's T-Shirts & Polos"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>

              <div>
                <span className="block text-xs font-semibold text-ink">Reference Diagram / Image (Optional)</span>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    value={imageUrl}
                    onChange={(e) => {
                      setImageUrl(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="https://... or upload"
                    className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                  <label className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface-muted px-3 text-xs font-semibold text-ink hover:bg-surface">
                    <Upload size={14} />
                    Upload
                    <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImageUpload} />
                  </label>
                </div>
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => {
                  setIsActive(e.target.checked);
                  setDirty(true);
                }}
                className="size-4 rounded border-line accent-accent"
              />
              Active (visible on storefront products)
            </label>
          </section>

          <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Measurement Table</h2>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={addColumn}>
                  <Plus size={14} /> Add Column
                </Button>
                <Button type="button" variant="secondary" onClick={addRow}>
                  <Plus size={14} /> Add Row
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted">
                  <tr>
                    {columns.map((col, ci) => (
                      <th key={ci} className="p-2">
                        <div className="flex items-center gap-1">
                          <input
                            value={col}
                            onChange={(e) => {
                              const next = [...columns];
                              next[ci] = e.target.value;
                              setColumns(next);
                              setDirty(true);
                            }}
                            className="h-8 w-full min-w-[90px] rounded-lg border border-line bg-surface px-2 text-xs font-semibold text-ink outline-none focus:border-accent"
                          />
                          {columns.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => removeColumn(ci)}
                              className="rounded p-1 text-muted hover:text-danger cursor-pointer"
                            >
                              <X size={13} />
                            </button>
                          ) : null}
                        </div>
                      </th>
                    ))}
                    <th className="w-10 p-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row, ri) => (
                    <tr key={ri}>
                      {columns.map((_, ci) => (
                        <td key={ci} className="p-2">
                          <input
                            value={row[ci] ?? ""}
                            onChange={(e) => {
                              const next = rows.map((r, idx) =>
                                idx === ri ? r.map((cell, cIdx) => (cIdx === ci ? e.target.value : cell)) : r,
                              );
                              setRows(next);
                              setDirty(true);
                            }}
                            className="h-8 w-full min-w-[90px] rounded-lg border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent"
                          />
                        </td>
                      ))}
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() => removeRow(ri)}
                          className="rounded p-1 text-muted hover:text-danger cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-6 py-3 backdrop-blur-sm">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <span className="text-xs text-muted">{dirty ? "Unsaved changes." : "Up to date."}</span>
              <div className="flex items-center gap-2">
                <Link
                  href="/products/size-guides"
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
                >
                  Cancel
                </Link>
                <Button type="submit" variant="primary" disabled={saving}>
                  <Save size={14} />
                  {saving ? "Saving..." : isEdit ? "Save Changes" : "Create Size Guide"}
                </Button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

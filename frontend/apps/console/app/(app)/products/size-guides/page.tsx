"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { confirmAction, PageHeader, notify } from "@selfx/ui";
import { Info, Pencil, Plus, RefreshCw, Ruler, Search, Trash2 } from "lucide-react";

type SizeGuide = {
  id: string;
  name: string;
  image_url: string | null;
  columns: string[];
  rows: string[][];
  rows_count: number;
  products_count: number;
  is_active: boolean;
};

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function SizeGuidesPage() {
  const [guides, setGuides] = useState<SizeGuide[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = search.trim()
        ? `/api/v1/catalog/own/size-guides?search=${encodeURIComponent(search.trim())}`
        : "/api/v1/catalog/own/size-guides";
      const res = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
      if (res.ok) {
        const json = await res.json();
        setGuides(json.data ?? []);
      }
    } catch {
      notify.error("Failed to load size guides.");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [load]);

  async function deleteGuide(g: SizeGuide) {
    const confirmed = await confirmAction({
      title: "Delete size guide?",
      message: `Delete size guide "${g.name}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    const res = await fetch(`/api/v1/catalog/own/size-guides/${g.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrf() },
    });
    const json = await res.json();
    if (!res.ok) {
      notify.error(json?.error?.message ?? "Could not delete size guide.");
      return;
    }
    notify.success("Size guide deleted.");
    void load();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Ruler size={20} />}
        title="Size Guides"
        description="Manage size charts and measurement tables linked to apparel and footwear products."
        chips={[
          { label: `${guides.length} guides`, tone: "neutral" },
          { label: `${guides.filter((g) => g.is_active).length} active`, tone: "success" },
        ]}
        actions={
          <Link
            href="/products/size-guides/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-2xs hover:opacity-95"
          >
            <Plus className="h-4 w-4" />
            Add Size Guide
          </Link>
        }
      />

      <div className="flex items-center gap-2.5 rounded-xl border border-accent/25 bg-accent-soft/40 px-4 py-3 text-[12.5px] text-ink">
        <Info className="h-4 w-4 shrink-0 text-accent" />
        <span>
          Attach a size guide on any product under <strong>Products &gt; Add / Edit</strong> so shoppers see accurate
          measurements before ordering. Guides currently linked to products cannot be deleted.
        </span>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search size guides..."
              className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[13px] text-ink outline-none focus:border-accent"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted hover:text-ink cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                <th className="w-16 px-4 py-3">Image</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Columns</th>
                <th className="w-20 px-4 py-3 text-center">Rows</th>
                <th className="w-24 px-4 py-3 text-center">Products</th>
                <th className="w-24 px-4 py-3">Status</th>
                <th className="w-24 px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!guides.length ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-muted">
                    <Ruler className="mx-auto mb-2 h-8 w-8 text-muted/40" />
                    {loading ? "Loading size guides..." : "No size guides yet. Click Add Size Guide to create one."}
                  </td>
                </tr>
              ) : (
                guides.map((g) => (
                  <tr key={g.id} className="hover:bg-surface-muted/40 transition">
                    <td className="px-4 py-3">
                      {g.image_url ? (
                        <img src={g.image_url} alt={g.name} className="h-9 w-9 rounded-lg border border-line object-cover" />
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold text-ink">{g.name}</td>
                    <td className="px-4 py-3 text-muted">{g.columns.join(" · ") || "—"}</td>
                    <td className="px-4 py-3 text-center font-medium text-ink">{g.rows_count}</td>
                    <td className="px-4 py-3 text-center font-medium text-ink">{g.products_count}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                          g.is_active ? "bg-success-soft text-success" : "bg-surface-muted text-muted"
                        }`}
                      >
                        {g.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/products/size-guides/${g.id}/edit`}
                          title="Edit size guide"
                          className="rounded-lg border border-line p-1.5 text-muted hover:bg-accent-soft hover:text-accent"
                        >
                          <Pencil className="h-4 w-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void deleteGuide(g)}
                          title="Delete size guide"
                          className="rounded-lg border border-line p-1.5 text-muted hover:bg-danger-soft hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

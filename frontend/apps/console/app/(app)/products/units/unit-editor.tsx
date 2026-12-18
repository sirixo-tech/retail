"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, PageHeader, notify, useUnsavedChanges } from "@selfx/ui";
import { ArrowLeft, CheckCircle2, Save, Scale } from "lucide-react";

type UnitRow = {
  id: string;
  name: string;
  short_name: string;
  base_unit_id?: string | null;
  operator?: string | null;
  operation_value?: number | null;
  allow_decimal?: boolean;
  status?: string;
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

export function UnitEditorPage({ unitId }: { unitId?: string }) {
  const router = useRouter();
  const isEdit = Boolean(unitId);

  const [units, setUnits] = useState<UnitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [baseUnitId, setBaseUnitId] = useState("");
  const [operator, setOperator] = useState<"*" | "/">("*");
  const [operationValue, setOperationValue] = useState("1");
  const [allowDecimal, setAllowDecimal] = useState(false);
  const [active, setActive] = useState(true);
  const [dirty, setDirty] = useState(false);

  useUnsavedChanges(dirty, "Units");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/v1/catalog/own/units", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const json = await res.json();
        const list: UnitRow[] = json.data ?? [];
        if (cancelled) return;
        setUnits(list);
        if (unitId) {
          const found = list.find((u) => u.id === unitId);
          if (found) {
            setName(found.name ?? "");
            setShortName(found.short_name ?? "");
            setBaseUnitId(found.base_unit_id ?? "");
            setOperator(found.operator === "/" ? "/" : "*");
            setOperationValue(String(found.operation_value ?? 1));
            setAllowDecimal(Boolean(found.allow_decimal));
            setActive((found.status ?? "active") === "active");
          } else {
            notify.error("Unit not found.");
          }
        }
      } catch {
        notify.error("Could not load unit details.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [unitId]);

  const baseUnit = units.find((u) => u.id === baseUnitId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      notify.error("Unit name is required.");
      return;
    }
    if (!shortName.trim()) {
      notify.error("Short symbol is required.");
      return;
    }

    setSaving(true);
    try {
      const url = isEdit ? `/api/v1/catalog/own/units/${unitId}` : "/api/v1/catalog/own/units";
      const method = isEdit ? "PATCH" : "POST";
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
          short_name: shortName.trim(),
          base_unit_id: baseUnitId || null,
          operator,
          operation_value: Number(operationValue) || 1,
          allow_decimal: allowDecimal,
          status: active ? "active" : "inactive",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        notify.error(json?.error?.message ?? "Failed to save unit.");
        return;
      }
      setDirty(false);
      notify.success(isEdit ? "Unit updated." : "Unit created.");
      router.push("/products/units");
    } catch {
      notify.error("Network error while saving unit.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 pb-24">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Link href="/products/units" className="inline-flex items-center gap-1.5 font-medium text-muted hover:text-ink">
          <ArrowLeft size={14} />
          Units
        </Link>
        <span>/</span>
        <span className="font-medium text-ink">{isEdit ? "Edit Unit" : "Add Unit"}</span>
      </div>

      <PageHeader
        icon={<Scale size={20} />}
        title={isEdit ? "Edit Unit of Measure" : "Add Unit of Measure"}
        description="Configure base units, pack/carton conversions, and decimal rules used across POS, purchasing, and weighing scales."
        chips={[
          { label: active ? "Active" : "Inactive", tone: active ? "success" : "neutral" },
          { label: allowDecimal ? "Decimals allowed" : "Whole quantities", tone: "info" },
        ]}
        actions={
          <Link
            href="/products/units"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            <ArrowLeft size={14} />
            Back to Units
          </Link>
        }
      />

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-xs text-muted">
          Loading unit configuration...
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs lg:col-span-8">
            <h2 className="text-sm font-semibold text-ink">Unit Details</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Unit Name <span className="text-danger">*</span>
                <input
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="e.g. Kilogram, Piece, Carton of 12"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs font-semibold text-ink">
                Short Symbol <span className="text-danger">*</span>
                <input
                  required
                  maxLength={20}
                  value={shortName}
                  onChange={(e) => {
                    setShortName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="e.g. kg, pc, ctn"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block text-xs font-semibold text-ink">
                Base Unit (Optional)
                <select
                  value={baseUnitId}
                  onChange={(e) => {
                    setBaseUnitId(e.target.value);
                    setDirty(true);
                  }}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  <option value="">None (Base unit)</option>
                  {units
                    .filter((u) => u.id !== unitId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.short_name})
                      </option>
                    ))}
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Conversion Operator
                <select
                  value={operator}
                  onChange={(e) => {
                    setOperator(e.target.value === "/" ? "/" : "*");
                    setDirty(true);
                  }}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  <option value="*">Multiply (*)</option>
                  <option value="/">Divide (/)</option>
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Conversion Factor
                <input
                  type="number"
                  min="0.0001"
                  step="0.001"
                  value={operationValue}
                  onChange={(e) => {
                    setOperationValue(e.target.value);
                    setDirty(true);
                  }}
                  className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-muted/40 p-3.5">
                <input
                  type="checkbox"
                  checked={allowDecimal}
                  onChange={(e) => {
                    setAllowDecimal(e.target.checked);
                    setDirty(true);
                  }}
                  className="mt-0.5 size-4 rounded border-line accent-accent"
                />
                <div>
                  <p className="text-xs font-semibold text-ink">Allow Decimal Quantities</p>
                  <p className="text-[11.5px] text-muted">Enable fractional weights or measures such as 0.250 kg or 1.5 L.</p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-muted/40 p-3.5">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => {
                    setActive(e.target.checked);
                    setDirty(true);
                  }}
                  className="mt-0.5 size-4 rounded border-line accent-accent"
                />
                <div>
                  <p className="text-xs font-semibold text-ink">Active Unit</p>
                  <p className="text-[11.5px] text-muted">Available when creating products, purchase orders, and POS sales.</p>
                </div>
              </label>
            </div>
          </section>

          <aside className="space-y-4 lg:col-span-4">
            <div className="sticky top-6 rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Live Conversion Preview</h3>
              <div className="rounded-xl border border-line bg-surface-muted/40 p-4">
                <p className="text-base font-semibold text-ink">{name.trim() || "Unit Name"}</p>
                <p className="mt-0.5 font-mono text-xs text-accent">{shortName.trim() || "symbol"}</p>
                <p className="mt-3 text-xs text-muted">
                  {baseUnit
                    ? `1 ${shortName.trim() || "unit"} = 1 ${operator} ${operationValue || 1} ${baseUnit.short_name}`
                    : "Standalone base unit (no parent conversion)"}
                </p>
              </div>
              <ul className="space-y-2 text-xs text-muted">
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className={name.trim() ? "text-success" : "text-line"} />
                  Unit name set
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 size={14} className={shortName.trim() ? "text-success" : "text-line"} />
                  Short symbol configured
                </li>
              </ul>
            </div>
          </aside>

          {/* Sticky Bottom Save Bar */}
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 px-6 py-3 backdrop-blur-sm">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
              <span className="text-xs text-muted">
                {dirty ? "You have unsaved changes." : "All changes saved."}
              </span>
              <div className="flex items-center gap-2">
                <Link
                  href="/products/units"
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
                >
                  Cancel
                </Link>
                <Button type="submit" variant="primary" disabled={saving}>
                  <Save size={14} />
                  {saving ? "Saving..." : isEdit ? "Save Changes" : "Create Unit"}
                </Button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

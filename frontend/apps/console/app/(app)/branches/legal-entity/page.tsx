"use client";

import { ArrowLeft, Building2, FileText, MapPin, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { DatePicker, notify } from "@selfx/ui";

type LegalEntityRow = {
  id: string;
  name: string;
  gstin?: string | null;
  state?: string | null;
  region?: string | null;
  city?: string | null;
  registered_address?: string | null;
  effective_from?: string | null;
  status?: string;
  locations_count?: number;
};

function csrf(): string {
  return decodeURIComponent(
    document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function AddLegalEntityPage() {
  const router = useRouter();
  const [entities, setEntities] = useState<LegalEntityRow[]>([]);
  const [name, setName] = useState("");
  const [gstin, setGstin] = useState("");
  const [state, setState] = useState("");
  const [region, setRegion] = useState("");
  const [city, setCity] = useState("");
  const [registeredAddress, setRegisteredAddress] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [saving, setSaving] = useState(false);

  const loadEntities = useCallback(async () => {
    const res = await fetch("/api/v1/legal-entities", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const body = await res.json();
      setEntities(Array.isArray(body?.data) ? body.data : []);
    }
  }, []);

  useEffect(() => {
    void loadEntities();
  }, [loadEntities]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/legal-entities", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify({
          name,
          gstin: gstin.trim() || null,
          state: state.trim() || null,
          region: region.trim() || null,
          city: city.trim() || null,
          registered_address: registeredAddress.trim() || null,
          effective_from: effectiveFrom || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        notify.error(body?.error?.message ?? "Could not save the legal entity.");
        return;
      }
      setName("");
      setGstin("");
      setState("");
      setRegion("");
      setCity("");
      setRegisteredAddress("");
      setEffectiveFrom("");
      notify.success("Legal entity registered.");
      await loadEntities();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            href="/branches"
            className="inline-flex size-9 items-center justify-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-ink">Add legal entity</h1>
            <p className="text-[13px] text-muted">
              Register company legal entities, state-wise GSTINs, and regional hierarchy for stores and warehouses.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => router.push("/branches")}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs hover:bg-surface-muted"
        >
          Back to Locations
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.05fr_1.2fr]">
        {/* Create Form */}
        <form onSubmit={save} className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="flex items-start gap-3 border-b border-line pb-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-orange-200 bg-orange-50 text-[#ea580c]">
              <Building2 size={16} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Entity Registration &amp; Statutory Details</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">
                Validate statutory GST setup against your official state registration before linking branches.
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-[13px] font-semibold text-ink sm:col-span-2">
              Legal entity name <span className="text-rose-500">*</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Midstar Retail Private Limited"
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-normal text-ink outline-none transition focus:border-[#ea580c] focus:ring-2 focus:ring-[#ea580c]/15"
              />
            </label>

            <label className="block text-[13px] font-semibold text-ink">
              State GSTIN
              <input
                value={gstin}
                maxLength={15}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="15-character GSTIN"
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] font-normal text-ink uppercase outline-none transition focus:border-[#ea580c]"
              />
            </label>

            <div>
              <label className="block text-[13px] font-semibold text-ink">Effective from</label>
              <DatePicker
                value={effectiveFrom}
                onChange={setEffectiveFrom}
                placeholder="Select effective date"
                className="mt-1.5"
                triggerClassName="h-10 text-[13px] font-normal"
              />
            </div>

            <label className="block text-[13px] font-semibold text-ink">
              State
              <input
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="e.g., Karnataka"
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-normal text-ink outline-none transition focus:border-[#ea580c]"
              />
            </label>

            <label className="block text-[13px] font-semibold text-ink">
              Region / Zone
              <input
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g., South Region"
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-normal text-ink outline-none transition focus:border-[#ea580c]"
              />
            </label>

            <label className="block text-[13px] font-semibold text-ink sm:col-span-2">
              Headquarters City
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g., Bengaluru"
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-normal text-ink outline-none transition focus:border-[#ea580c]"
              />
            </label>

            <label className="block text-[13px] font-semibold text-ink sm:col-span-2">
              Registered office address
              <textarea
                rows={2}
                value={registeredAddress}
                onChange={(e) => setRegisteredAddress(e.target.value)}
                placeholder="Registered statutory office address"
                className="mt-1.5 w-full rounded-xl border border-line bg-surface p-3 text-[13.5px] font-normal text-ink outline-none transition focus:border-[#ea580c]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
            <Link
              href="/branches"
              className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#ea580c] px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#c2410c] disabled:opacity-60"
            >
              <Plus size={15} />
              {saving ? "Saving..." : "Save legal entity"}
            </button>
          </div>
        </form>

        {/* Registered Entities Directory */}
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="flex items-center justify-between border-b border-line pb-4">
            <div className="flex items-center gap-2.5">
              <FileText size={16} className="text-[#ea580c]" />
              <h2 className="text-[15px] font-semibold text-ink">Registered Legal Entities ({entities.length})</h2>
            </div>
          </div>

          {entities.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-line bg-surface-muted/30 p-8 text-center">
              <Building2 size={24} className="mx-auto text-muted" />
              <p className="mt-2 text-[13.5px] font-medium text-ink">No legal entities registered yet</p>
              <p className="mt-1 text-[12px] text-muted">
                Create your company legal entity on the left to map retail stores, warehouses, and online fulfillment hubs.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-line rounded-xl border border-line">
              {entities.map((ent) => (
                <div key={ent.id} className="flex flex-wrap items-start justify-between gap-3 p-4 hover:bg-surface-muted/30">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-ink">{ent.name}</span>
                      <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase text-emerald-700">
                        {ent.status ?? "active"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                      {ent.gstin ? <span className="font-mono text-ink">GSTIN: {ent.gstin}</span> : <span>GSTIN: Not set</span>}
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={11} />
                        {[ent.city, ent.region, ent.state].filter(Boolean).join(", ") || "Geography not set"}
                      </span>
                    </div>
                    {ent.registered_address ? (
                      <p className="text-[12px] text-muted">{ent.registered_address}</p>
                    ) : null}
                  </div>
                  <div className="rounded-lg border border-line bg-surface-muted/50 px-2.5 py-1 text-[11.5px] font-semibold text-ink">
                    {ent.locations_count ?? 0} linked locations
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

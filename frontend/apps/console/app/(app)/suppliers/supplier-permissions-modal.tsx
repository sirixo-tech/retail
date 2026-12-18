"use client";

import { Check, Shield, X } from "lucide-react";
import { useEffect, useState } from "react";

interface PermItem {
  code: string;
  label: string;
  description: string;
}

function xsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function SupplierPermissionsModal({
  supplierId,
  supplierName,
  onClose,
}: {
  supplierId: string | null;
  supplierName: string;
  onClose: () => void;
}) {
  const [catalog, setCatalog] = useState<PermItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [hasLogin, setHasLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!supplierId) return;
    setLoading(true);
    setNotice(null);
    void fetch(`/api/v1/suppliers/${supplierId}/permissions`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        setCatalog(body?.data?.catalog ?? []);
        setSelected(body?.data?.permissions ?? []);
        setHasLogin(Boolean(body?.data?.has_login));
      })
      .finally(() => setLoading(false));
  }, [supplierId]);

  if (!supplierId) return null;

  function toggle(code: string) {
    setSelected((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  }

  async function save() {
    if (!supplierId) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/suppliers/${supplierId}/permissions`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrf(),
        },
        body: JSON.stringify({ permissions: selected }),
      });
      if (res.ok) {
        setNotice("Supplier role permissions updated.");
      } else {
        setNotice("Could not save supplier permissions.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600">
              <Shield size={18} />
            </span>
            <div>
              <h3 className="text-[15.5px] font-bold text-ink">Supplier Role Permissions</h3>
              <p className="mt-0.5 text-xs text-muted">
                {supplierName} — choose which workspace modules this supplier can access upon sign-in.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permissions dialog"
            title="Close permissions dialog"
            className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-surface-muted hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        {!loading && !hasLogin && (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
            This supplier does not have a portal login yet. Permissions saved here will apply as soon as login credentials are provisioned.
          </div>
        )}

        {notice && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700">
            {notice}
          </div>
        )}

        <div className="mt-5 space-y-2.5">
          {loading ? (
            <div className="py-8 text-center text-xs text-muted">Loading permissions...</div>
          ) : (
            catalog.map((perm) => {
              const checked = selected.includes(perm.code);
              return (
                <button
                  key={perm.code}
                  type="button"
                  onClick={() => toggle(perm.code)}
                  className={`flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition ${
                    checked
                      ? "border-accent bg-accent-soft/40"
                      : "border-line bg-surface hover:bg-surface-muted/50"
                  }`}
                >
                  <div>
                    <div className="text-[13.5px] font-semibold text-ink">{perm.label}</div>
                    <div className="mt-0.5 text-[12px] text-muted">{perm.description}</div>
                  </div>
                  <span
                    className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border ${
                      checked
                        ? "border-accent bg-accent text-accent-ink"
                        : "border-line bg-surface"
                    }`}
                  >
                    {checked && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            Close
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void save()}
            className="h-10 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Permissions"}
          </button>
        </div>
      </div>
    </div>
  );
}

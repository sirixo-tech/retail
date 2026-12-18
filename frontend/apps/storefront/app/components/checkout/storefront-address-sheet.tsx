"use client";

import { useState } from "react";
import {
  Briefcase,
  Check,
  Edit3,
  Home,
  MapPin,
  Navigation,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  createSavedAddress,
  deleteSavedAddress,
  updateSavedAddress,
  type StorefrontAddress,
  type ThemePalette,
} from "../../lib/storefront-client";

interface StorefrontAddressSheetProps {
  open: boolean;
  storeSlug: string;
  palette: ThemePalette;
  addresses: StorefrontAddress[];
  selectedAddressId: string | null;
  customerDefaultName?: string;
  customerDefaultPhone?: string;
  onClose: () => void;
  onSelect: (addr: StorefrontAddress) => void;
  onAddressesChange: (next: StorefrontAddress[]) => void;
  onPickOnMap?: (
    onPicked: (picked: {
      address: string;
      landmark?: string;
      pincode?: string;
      city?: string;
      latitude?: number | null;
      longitude?: number | null;
    }) => void,
  ) => void;
}

export function StorefrontAddressSheet({
  open,
  storeSlug,
  palette,
  addresses,
  selectedAddressId,
  customerDefaultName = "",
  customerDefaultPhone = "",
  onClose,
  onSelect,
  onAddressesChange,
  onPickOnMap,
}: StorefrontAddressSheetProps) {
  const [formMode, setFormMode] = useState<"list" | "add" | "edit">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("Home");
  const [recipientName, setRecipientName] = useState(customerDefaultName);
  const [recipientPhone, setRecipientPhone] = useState(customerDefaultPhone);
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [landmark, setLandmark] = useState("");
  const [city, setCity] = useState("");
  const [pincode, setPincode] = useState("");
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const openAdd = () => {
    setEditingId(null);
    setLabel("Home");
    setRecipientName(customerDefaultName);
    setRecipientPhone(customerDefaultPhone);
    setLine1("");
    setLine2("");
    setLandmark("");
    setCity("");
    setPincode("");
    setLatitude(null);
    setLongitude(null);
    setIsDefault(addresses.length === 0);
    setError(null);
    setFormMode("add");
  };

  const openEdit = (addr: StorefrontAddress) => {
    setEditingId(addr.id);
    setLabel(addr.label || "Home");
    setRecipientName(addr.recipient_name || customerDefaultName);
    setRecipientPhone(addr.recipient_phone || customerDefaultPhone);
    setLine1(addr.line1 || "");
    setLine2(addr.line2 || "");
    setLandmark(addr.landmark || "");
    setCity(addr.city || "");
    setPincode(addr.pincode || "");
    setLatitude(addr.latitude ?? null);
    setLongitude(addr.longitude ?? null);
    setIsDefault(Boolean(addr.is_default));
    setError(null);
    setFormMode("edit");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!line1.trim()) {
      setError("Please enter your complete street / house delivery address.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        label: label.trim() || "Home",
        recipient_name: recipientName.trim() || undefined,
        recipient_phone: recipientPhone.trim() || undefined,
        line1: line1.trim(),
        line2: line2.trim() || undefined,
        landmark: landmark.trim() || undefined,
        city: city.trim() || undefined,
        pincode: pincode.trim() || undefined,
        latitude,
        longitude,
        is_default: isDefault,
      };
      const result =
        formMode === "edit" && editingId
          ? await updateSavedAddress(storeSlug, editingId, payload)
          : await createSavedAddress(storeSlug, payload);

      onAddressesChange(result.addresses);
      onSelect(result.address);
      setFormMode("list");
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not save address.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      const result = await deleteSavedAddress(storeSlug, id);
      onAddressesChange(result.addresses);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not delete address.");
    } finally {
      setDeletingId(null);
    }
  };

  const renderLabelIcon = (lbl: string) => {
    const low = lbl.toLowerCase();
    if (low.includes("work") || low.includes("office")) return <Briefcase className="size-4" />;
    if (low.includes("home")) return <Home className="size-4" />;
    return <MapPin className="size-4" />;
  };

  return (
    <div className="fixed inset-0 z-[115] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border shadow-2xl"
        style={{ backgroundColor: palette.surface, borderColor: palette.border, color: palette.text }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: palette.border }}
        >
          <div>
            <h2 className="text-[16px] font-bold" style={{ color: palette.text }}>
              {formMode === "list"
                ? "Select Delivery Address"
                : formMode === "edit"
                  ? "Edit Saved Address"
                  : "Add New Delivery Address"}
            </h2>
            <p className="mt-0.5 text-[12px]" style={{ color: palette.muted }}>
              {formMode === "list"
                ? "Choose where we should deliver your order."
                : "Saved securely to your account for instant future checkouts."}
            </p>
          </div>
          <button
            type="button"
            onClick={formMode === "list" ? onClose : () => setFormMode("list")}
            className="inline-flex size-8 items-center justify-center rounded-xl transition hover:opacity-80 cursor-pointer"
            style={{ backgroundColor: palette.canvas, color: palette.text }}
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-medium text-rose-700">
              {error}
            </div>
          ) : null}

          {formMode === "list" ? (
            <>
              <button
                type="button"
                onClick={openAdd}
                className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-3 text-[13.5px] font-bold transition hover:opacity-85 cursor-pointer"
                style={{
                  borderColor: palette.primary,
                  backgroundColor: palette.primarySoft,
                  color: palette.primary,
                }}
              >
                <Plus className="size-4" />
                Add New Delivery Address
              </button>

              {addresses.length === 0 ? (
                <div
                  className="rounded-2xl border p-8 text-center"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas }}
                >
                  <MapPin className="mx-auto size-8 opacity-40" />
                  <p className="mt-2.5 text-[14px] font-semibold" style={{ color: palette.text }}>
                    No saved addresses yet
                  </p>
                  <p className="mt-1 text-[12.5px]" style={{ color: palette.muted }}>
                    Add your home or work address once for one-tap checkout next time.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {addresses.map((addr) => {
                    const isSelected = selectedAddressId === addr.id;
                    return (
                      <div
                        key={addr.id}
                        className="rounded-2xl border-2 p-4 transition"
                        style={{
                          borderColor: isSelected ? palette.primary : palette.border,
                          backgroundColor: isSelected ? palette.primarySoft : palette.surface,
                        }}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              onSelect(addr);
                              onClose();
                            }}
                            className="flex flex-1 items-start gap-3 text-left cursor-pointer"
                          >
                            <span
                              className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl"
                              style={{
                                backgroundColor: isSelected ? palette.primary : palette.canvas,
                                color: isSelected ? palette.primaryInk : palette.text,
                              }}
                            >
                              {renderLabelIcon(addr.label)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-bold" style={{ color: palette.text }}>
                                  {addr.label || "Home"}
                                </span>
                                {addr.is_default ? (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                                    style={{ backgroundColor: palette.successSoft, color: palette.success }}
                                  >
                                    Default
                                  </span>
                                ) : null}
                                {isSelected ? (
                                  <span
                                    className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                                    style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                                  >
                                    <Check className="size-3" /> Selected
                                  </span>
                                ) : null}
                              </div>
                              <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: palette.muted }}>
                                {addr.full_address || addr.line1}
                              </p>
                              {(addr.recipient_name || addr.recipient_phone) ? (
                                <p className="mt-1 text-[11.5px] font-medium" style={{ color: palette.muted }}>
                                  Receiver: {[addr.recipient_name, addr.recipient_phone].filter(Boolean).join(" · ")}
                                </p>
                              ) : null}
                            </div>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEdit(addr)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border transition hover:opacity-80 cursor-pointer"
                              style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.text }}
                              title="Edit address"
                            >
                              <Edit3 className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === addr.id}
                              onClick={() => void handleDelete(addr.id)}
                              className="inline-flex size-8 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                              title="Delete address"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              {onPickOnMap ? (
                <button
                  type="button"
                  onClick={() =>
                    onPickOnMap((picked) => {
                      if (picked.address) setLine1(picked.address);
                      if (picked.landmark) setLandmark(picked.landmark);
                      if (picked.pincode) setPincode(picked.pincode);
                      if (picked.city) setCity(picked.city);
                      if (picked.latitude !== undefined) setLatitude(picked.latitude);
                      if (picked.longitude !== undefined) setLongitude(picked.longitude);
                    })
                  }
                  className="flex w-full items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold transition hover:opacity-90 cursor-pointer"
                  style={{
                    borderColor: palette.primary,
                    backgroundColor: palette.primarySoft,
                    color: palette.primary,
                  }}
                >
                  <Navigation className="size-4" />
                  Pin exact location on map / Use GPS
                </button>
              ) : null}

              <div>
                <label className="mb-1.5 block text-[12px] font-semibold" style={{ color: palette.text }}>
                  Save As
                </label>
                <div className="flex flex-wrap gap-2">
                  {["Home", "Work", "Other"].map((tag) => {
                    const active = label === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setLabel(tag)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-[12.5px] font-semibold transition cursor-pointer"
                        style={{
                          borderColor: active ? palette.primary : palette.border,
                          backgroundColor: active ? palette.primary : palette.surface,
                          color: active ? palette.primaryInk : palette.text,
                        }}
                      >
                        {renderLabelIcon(tag)}
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                  House / Flat / Street Address *
                </label>
                <textarea
                  rows={2}
                  required
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="House no., floor, apartment, street name"
                  className="w-full rounded-xl border px-3.5 py-2.5 text-[13px] outline-none"
                  style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Landmark (Optional)
                  </label>
                  <input
                    type="text"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    placeholder="Near park / school"
                    className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    City
                  </label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Bengaluru"
                    className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    PIN Code
                  </label>
                  <input
                    type="text"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="560038"
                    className="h-10 w-full rounded-xl border px-3.5 font-mono text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Receiver Name
                  </label>
                  <input
                    type="text"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    placeholder="Full name"
                    className="h-10 w-full rounded-xl border px-3.5 text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-semibold" style={{ color: palette.text }}>
                    Receiver Phone
                  </label>
                  <input
                    type="tel"
                    value={recipientPhone}
                    onChange={(e) => setRecipientPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit phone"
                    className="h-10 w-full rounded-xl border px-3.5 font-mono text-[13px] outline-none"
                    style={{ borderColor: palette.border, backgroundColor: palette.canvas, color: palette.text }}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-[12.5px] font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="size-4 rounded"
                />
                <span>Make this my default delivery address</span>
              </label>

              <div className="flex items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setFormMode("list")}
                  className="h-11 flex-1 rounded-xl border text-[13.5px] font-semibold cursor-pointer"
                  style={{ borderColor: palette.border, backgroundColor: palette.surface, color: palette.text }}
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-11 flex-[2] rounded-xl text-[13.5px] font-bold shadow-xs transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                  style={{ backgroundColor: palette.primary, color: palette.primaryInk }}
                >
                  {saving ? "Saving..." : "Save & Deliver Here"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

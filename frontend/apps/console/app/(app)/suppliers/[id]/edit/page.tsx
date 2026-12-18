"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SupplierForm, type SupplierFormValues } from "../../supplier-form";

export default function EditSupplierPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id || "");
  const [initialValues, setInitialValues] = useState<Partial<SupplierFormValues> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    fetch(`/api/v1/suppliers/${id}`, { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => r.json())
      .then((json) => {
        if (!alive) return;
        const s = json?.data?.supplier;
        if (!s) {
          setError(json?.error?.message || "Supplier not found.");
          return;
        }
        setInitialValues({
          name: s.name || "",
          legal_name: s.legal_name || "",
          trade_name: s.trade_name || "",
          supplier_code: s.supplier_code || "",
          category: s.category || "",
          supplier_type: s.supplier_type || "general",
          onboarding_status: s.onboarding_status || "approved",
          status: s.status || "active",
          tax_registration_type: s.tax_registration_type || "regular",
          gstin: s.gstin || "",
          pan: s.pan || "",
          msme_number: s.msme_number || "",
          fssai_number: s.fssai_number || "",
          website: s.website || "",
          kyc_document_ref: s.kyc_document_ref || "",
          contact_name: s.contact_name || "",
          contact_designation: s.contact_designation || "",
          phone: s.phone || "",
          alternate_phone: s.alternate_phone || "",
          whatsapp_number: s.whatsapp_number || "",
          email: s.email || "",
          accounts_email: s.accounts_email || "",
          preferred_notify_channel: s.preferred_notify_channel || "email",
          address_line1: s.address_line1 || s.address || "",
          address_line2: s.address_line2 || "",
          city: s.city || "",
          state: s.state || "",
          postal_code: s.postal_code || "",
          country: s.country || "India",
          dispatch_address: s.dispatch_address || "",
          payment_terms: s.payment_terms || "",
          lead_time_days: s.lead_time_days != null ? String(s.lead_time_days) : "",
          min_order_rupees: s.min_order_paise != null ? String(s.min_order_paise / 100) : "",
          moq_note: s.moq_note || "",
          currency: s.currency || "INR",
          bank_account_holder: s.bank_account_holder || "",
          bank_name: s.bank_name || "",
          bank_branch: s.bank_branch || "",
          bank_account_number: s.bank_account_number || "",
          bank_ifsc: s.bank_ifsc || "",
          bank_account_type: s.bank_account_type || "current",
          upi_id: s.upi_id || "",
          swift_code: s.swift_code || "",
        });
      })
      .catch(() => {
        if (alive) setError("Could not load supplier details.");
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-[13.5px] font-medium text-rose-700">
        {error}
      </div>
    );
  }

  if (!initialValues) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 py-8">
        <div className="h-8 w-56 animate-pulse rounded-xl bg-surface-2" />
        <div className="h-64 animate-pulse rounded-2xl bg-surface-2" />
      </div>
    );
  }

  return <SupplierForm mode="edit" supplierId={id} initialValues={initialValues} />;
}

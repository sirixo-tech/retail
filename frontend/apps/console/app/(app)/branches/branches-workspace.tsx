"use client";

import {
  ArrowLeft,
  ArrowRight,
  Award,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  ExternalLink,
  FileCheck2,
  Globe,
  Info,
  KeyRound,
  Layers,
  Mail,
  MapPin,
  Monitor,
  Pencil,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Route,
  Search,
  Star,
  Store,
  Trash2,
  Upload,
  UserCheck,
  Users,
  Warehouse,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DatePicker, confirmAction, notify } from "@selfx/ui";
import { OrganizationStoresManager } from "../organization-stores-manager";
import { Franchise360Modal } from "./franchise-360-modal";
import { FranchisePlansModal } from "./franchise-plans-modal";
import {
  buildOsmEmbedUrl,
  CITY_COORDINATE_PRESETS,
  DEFAULT_PROOF_SLOTS,
  formatInrFromPaise,
  getXsrfToken,
  type BranchStats,
  type FranchisePlan,
  type FranchiseProof,
  type StoreBranch,
} from "./franchise-types";
import { PinMap } from "../../../components/pin-map";
import { INDIAN_GST_STATES, normalizeGstStateCode } from "../../lib/indian-gst-states";

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
];

type BranchWithRouting = StoreBranch & {
  accepts_online_orders?: boolean | null;
  service_radius_km?: number | string | null;
  serviceable_pincodes?: string[] | string | null;
  max_concurrent_orders?: number | null;
  online_routing_priority?: number | null;
  settings?: Record<string, unknown> | null;
};

function parsePincodesToArray(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );
}

function formatPincodesForInput(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((p) => String(p).trim())
      .filter(Boolean)
      .join(", ");
  }
  if (typeof raw === "string") return raw;
  return "";
}

function formatLocalTime(tz?: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz || "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date());
  } catch {
    return "—";
  }
}

export function BranchesWorkspace({
  lockedScope = "branches",
}: {
  lockedScope?: "branches" | "franchises";
}) {
  const isFranchiseOnly = lockedScope === "franchises";
  const isBranchesOnly = lockedScope === "branches";
  const [roleChecked, setRoleChecked] = useState(false);
  const [isOrganization, setIsOrganization] = useState(false);
  const [orgScopeTab, setOrgScopeTab] = useState<"branches" | "member_outlets">("branches");
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);

  const [stores, setStores] = useState<StoreBranch[]>([]);
  const [stats, setStats] = useState<BranchStats>({
    total_locations: 1,
    franchises_count: 0,
    company_owned_count: 1,
    plan_limit: 20,
    with_orders: 0,
    default_location: "Main Branch",
  });
  const [franchisePlans, setFranchisePlans] = useState<FranchisePlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [franchiseWorkspaceMode, setFranchiseWorkspaceMode] = useState(isFranchiseOnly);

  const [formViewOpen, setFormViewOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreBranch | null>(null);
  const [branchLat, setBranchLat] = useState<number>(12.9716);
  const [branchLng, setBranchLng] = useState<number>(77.5946);
  const [convertingExistingBranch, setConvertingExistingBranch] = useState(false);
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [viewFranchiseId, setViewFranchiseId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [impersonatingId, setImpersonatingId] = useState<string | null>(null);
  const setError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };
  const setNotice = (msg: string | null) => {
    if (msg) notify.success(msg);
  };
  const [viewMode, setViewMode] = useState<"branches" | "locations">("branches");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Standard Branch Form Fields
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [publicSlug, setPublicSlug] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [gstin, setGstin] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("");
  const [stateCode, setStateCode] = useState("");
  const [pincode, setPincode] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [isDefault, setIsDefault] = useState(false);
  const [legalEntityId, setLegalEntityId] = useState("");
  const [primaryWarehouseId, setPrimaryWarehouseId] = useState("");
  const [secondaryWarehouseId, setSecondaryWarehouseId] = useState("");
  const [legalEntities, setLegalEntities] = useState<{ id: string; name: string }[]>([]);

  // Online Routing & Delivery Capacity Fields
  const [acceptsOnlineOrders, setAcceptsOnlineOrders] = useState(true);
  const [serviceRadiusKm, setServiceRadiusKm] = useState("");
  const [serviceablePincodes, setServiceablePincodes] = useState("");
  const [maxConcurrentOrders, setMaxConcurrentOrders] = useState("");
  const [onlineRoutingPriority, setOnlineRoutingPriority] = useState("100");

  // Franchise Enrollment / Mode Fields
  const [franchiseModeEnabled, setFranchiseModeEnabled] = useState(false);
  const [frOwnerName, setFrOwnerName] = useState("");
  const [frOwnerEmail, setFrOwnerEmail] = useState("");
  const [frOwnerPassword, setFrOwnerPassword] = useState("");
  const [frOwnerPhone, setFrOwnerPhone] = useState("");
  const [frLegalEntity, setFrLegalEntity] = useState("");
  const [frGstin, setFrGstin] = useState("");
  const [frPan, setFrPan] = useState("");
  const [frGovId, setFrGovId] = useState("");
  const [frTradeLicense, setFrTradeLicense] = useState("");
  const [frPlanId, setFrPlanId] = useState("");
  const [frBillingCycle, setFrBillingCycle] = useState<"monthly" | "yearly" | "quarterly">("monthly");
  const [frPlanFeeRupees, setFrPlanFeeRupees] = useState("15000");
  const [frSetupFeeRupees, setFrSetupFeeRupees] = useState("100000");
  const [frDepositRupees, setFrDepositRupees] = useState("150000");
  const [frRoyaltyPercent, setFrRoyaltyPercent] = useState("5");
  const [frLatitude, setFrLatitude] = useState("12.9716");
  const [frLongitude, setFrLongitude] = useState("77.5946");
  const [frTerritoryName, setFrTerritoryName] = useState("");
  const [frTerritoryRadius, setFrTerritoryRadius] = useState("5");
  const [frStartDate, setFrStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [frEndDate, setFrEndDate] = useState(() => new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
  const [frNotes, setFrNotes] = useState("");
  const [frProofs, setFrProofs] = useState<FranchiseProof[]>(DEFAULT_PROOF_SLOTS);
  const [frCopyCatalog, setFrCopyCatalog] = useState(true);
  const [frGenerateInvoice, setFrGenerateInvoice] = useState(true);

  const loadBranchesAndFranchises = useCallback(async () => {
    setLoading(true);
    try {
      const [storesRes, franchiseRes, entRes] = await Promise.all([
        fetch("/api/v1/stores?include_franchises=1", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/franchises/overview", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
        fetch("/api/v1/legal-entities", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      ]);
      if (entRes && entRes.ok) {
        const eBody = await entRes.json().catch(() => null);
        if (Array.isArray(eBody?.data)) setLegalEntities(eBody.data);
      }
      if (storesRes.ok) {
        const body = (await storesRes.json()) as {
          data?: { stores: StoreBranch[]; stats: BranchStats; active_store_id?: string };
        };
        if (body.data) {
          setStores(body.data.stores ?? []);
          if (body.data.stats) setStats(body.data.stats);
          if (body.data.active_store_id) setActiveStoreId(body.data.active_store_id);
        }
      }
      if (franchiseRes && franchiseRes.ok) {
        const fBody = (await franchiseRes.json()) as { data?: { plans?: FranchisePlan[] } };
        if (fBody.data?.plans) {
          setFranchisePlans(fBody.data.plans);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      setViewMode(params.get("view") === "locations" ? "locations" : "branches");
      if (isFranchiseOnly) {
        setFranchiseWorkspaceMode(true);
        if (params.get("action") === "create") {
          setFranchiseModeEnabled(true);
          setFormViewOpen(true);
        }
      } else {
        setFranchiseWorkspaceMode(false);
      }
    }

    async function init() {
      try {
        const meRes = await fetch("/api/v1/auth/staff/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (meRes.ok) {
          const meBody = (await meRes.json()) as {
            data?: { tenant?: { kind?: string }; store?: { id?: string } };
          };
          if (!cancelled) {
            const org = meBody.data?.tenant?.kind === "organization";
            if (org) {
              const params = new URLSearchParams(window.location.search);
              window.location.replace(
                params.get("view") === "locations" ? "/organization/locations" : "/organization/stores",
              );
              return;
            }
            setIsOrganization(org);
            if (meBody.data?.store?.id) {
              setActiveStoreId(meBody.data.store.id);
            }
            setRoleChecked(true);
            await loadBranchesAndFranchises();
            return;
          }
        }
      } catch {
        // Fall through
      }
      if (!cancelled) {
        setRoleChecked(true);
        await loadBranchesAndFranchises();
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [loadBranchesAndFranchises]);

  function applyPlanSelection(planId: string) {
    setFrPlanId(planId);
    const matched = franchisePlans.find((p) => p.id === planId);
    if (matched) {
      setFrBillingCycle(matched.billing_cycle);
      setFrPlanFeeRupees(String(Math.round((matched.price_paise || 0) / 100)));
      setFrSetupFeeRupees(String(Math.round((matched.setup_fee_paise || 0) / 100)));
      setFrDepositRupees(String(Math.round((matched.security_deposit_paise || 0) / 100)));
      setFrRoyaltyPercent(String((matched.royalty_bps || 0) / 100));
      setFrTerritoryRadius(String(matched.territory_radius_km ?? 5));
    }
  }

  function resetFranchiseFields(defaultPlan?: FranchisePlan | null) {
    setFrOwnerName("");
    setFrOwnerEmail("");
    setFrOwnerPassword("");
    setFrOwnerPhone("");
    setFrLegalEntity("");
    setFrGstin("");
    setFrPan("");
    setFrGovId("");
    setFrTradeLicense("");
    const plan = defaultPlan ?? franchisePlans[0] ?? null;
    if (plan) {
      setFrPlanId(plan.id);
      setFrBillingCycle(plan.billing_cycle);
      setFrPlanFeeRupees(String(Math.round((plan.price_paise || 0) / 100)));
      setFrSetupFeeRupees(String(Math.round((plan.setup_fee_paise || 0) / 100)));
      setFrDepositRupees(String(Math.round((plan.security_deposit_paise || 0) / 100)));
      setFrRoyaltyPercent(String((plan.royalty_bps || 0) / 100));
      setFrTerritoryRadius(String(plan.territory_radius_km ?? 5));
    } else {
      setFrPlanId("");
      setFrBillingCycle("monthly");
      setFrPlanFeeRupees("15000");
      setFrSetupFeeRupees("100000");
      setFrDepositRupees("150000");
      setFrRoyaltyPercent("5");
      setFrTerritoryRadius("5");
    }
    setFrLatitude("12.9716");
    setFrLongitude("77.5946");
    setFrTerritoryName("");
    setFrStartDate(new Date().toISOString().slice(0, 10));
    setFrEndDate(new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
    setFrNotes("");
    setFrProofs(DEFAULT_PROOF_SLOTS.map((p) => ({ ...p })));
    setFrCopyCatalog(true);
    setFrGenerateInvoice(true);
  }

  function handleOpenCreate(startInFranchiseMode = franchiseWorkspaceMode) {
    setEditingStore(null);
    setConvertingExistingBranch(false);
    setName("");
    setCode("");
    setPublicSlug("");
    setContactPhone("");
    setContactEmail("");
    setGstin("");
    setAddressLine("");
    setCity(process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "");
    setStateCode("KA");
    setPincode("");
    setTimezone("Asia/Kolkata");
    setBranchLat(12.9716);
    setBranchLng(77.5946);
    setIsDefault(stores.length === 0 && !startInFranchiseMode);
    setLegalEntityId("");
    setPrimaryWarehouseId("");
    setSecondaryWarehouseId("");
    setAcceptsOnlineOrders(true);
    setServiceRadiusKm("");
    setServiceablePincodes("");
    setMaxConcurrentOrders("");
    setOnlineRoutingPriority("100");
    setFranchiseModeEnabled(startInFranchiseMode);
    resetFranchiseFields();
    setError(null);
    setFormViewOpen(true);
  }

  function handleOpenEdit(store: StoreBranch, forceConvertToFranchise = false) {
    setEditingStore(store);
    setConvertingExistingBranch(forceConvertToFranchise && !store.is_franchise);
    setName(store.name);
    setCode(store.code);
    setPublicSlug(store.public_slug || "");
    setContactPhone(store.contact_phone || "");
    setContactEmail(store.contact_email || "");
    setGstin(store.gstin || "");
    setAddressLine(store.address_line || "");
    setCity(store.city || "");
    setStateCode(normalizeGstStateCode(store.state_code));
    setPincode(store.pincode || "");
    setTimezone(store.timezone || "Asia/Kolkata");
    setBranchLat(typeof store.lat === "number" && Number.isFinite(store.lat) ? store.lat : 12.9716);
    setBranchLng(typeof store.lng === "number" && Number.isFinite(store.lng) ? store.lng : 77.5946);
    setIsDefault(store.is_default);
    setLegalEntityId(store.legal_entity_id || "");
    setPrimaryWarehouseId(store.primary_warehouse_id || "");
    setSecondaryWarehouseId(store.secondary_warehouse_id || "");

    const ext = store as BranchWithRouting;
    setAcceptsOnlineOrders(
      ext.accepts_online_orders !== undefined && ext.accepts_online_orders !== null
        ? Boolean(ext.accepts_online_orders)
        : true,
    );
    const rawRadius =
      ext.service_radius_km ??
      ext.delivery_radius_km ??
      (ext.settings?.delivery_radius_km as number | string | null | undefined);
    setServiceRadiusKm(
      rawRadius != null && Number.isFinite(Number(rawRadius)) && Number(rawRadius) > 0
        ? String(rawRadius)
        : "",
    );
    setServiceablePincodes(
      formatPincodesForInput(ext.serviceable_pincodes ?? ext.settings?.serviceable_pincodes),
    );
    setMaxConcurrentOrders(
      ext.max_concurrent_orders != null && Number.isFinite(Number(ext.max_concurrent_orders))
        ? String(ext.max_concurrent_orders)
        : "",
    );
    setOnlineRoutingPriority(
      ext.online_routing_priority != null && Number.isFinite(Number(ext.online_routing_priority))
        ? String(ext.online_routing_priority)
        : "100",
    );

    const isFr = Boolean(store.is_franchise) || forceConvertToFranchise;
    setFranchiseModeEnabled(isFr);

    if (store.is_franchise && store.franchise) {
      const fr = store.franchise;
      setFrOwnerName(fr.owner_name || "");
      setFrOwnerEmail(fr.owner_email || "");
      setFrOwnerPassword("");
      setFrOwnerPhone(fr.owner_phone || "");
      setFrLegalEntity(fr.legal_entity_name || "");
      setFrGstin(fr.gstin || store.gstin || "");
      setFrPan(fr.pan_number || "");
      setFrGovId(fr.aadhaar_or_gov_id || "");
      setFrTradeLicense(fr.trade_license_number || "");
      setFrPlanId(fr.plan_id || "");
      setFrBillingCycle((fr.billing_cycle as "monthly" | "yearly" | "quarterly") || "monthly");
      setFrPlanFeeRupees(String(Math.round((fr.plan_fee_paise || 0) / 100)));
      setFrSetupFeeRupees(String(Math.round((fr.setup_fee_paise || 0) / 100)));
      setFrDepositRupees(String(Math.round((fr.security_deposit_paise || 0) / 100)));
      setFrRoyaltyPercent(String((fr.royalty_bps || 0) / 100));
      setFrLatitude(fr.latitude != null ? String(fr.latitude) : "12.9716");
      setFrLongitude(fr.longitude != null ? String(fr.longitude) : "77.5946");
      setFrTerritoryName(fr.territory_name || "");
      setFrTerritoryRadius(String(fr.territory_radius_km ?? 5));
      setFrStartDate(fr.agreement_start_date || new Date().toISOString().slice(0, 10));
      setFrEndDate(fr.agreement_end_date || new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10));
      setFrNotes(fr.notes || "");
      setFrProofs(fr.proofs && fr.proofs.length > 0 ? fr.proofs : DEFAULT_PROOF_SLOTS.map((p) => ({ ...p })));
    } else {
      resetFranchiseFields();
      if (store.city) {
        const preset = CITY_COORDINATE_PRESETS.find((c) => store.city?.toLowerCase().includes(c.city.toLowerCase()));
        if (preset) {
          setFrLatitude(String(preset.lat));
          setFrLongitude(String(preset.lng));
        }
        setFrTerritoryName(`${store.city} Zone`);
      }
      if (store.contact_phone) setFrOwnerPhone(store.contact_phone);
      if (store.gstin) setFrGstin(store.gstin);
    }

    setError(null);
    setFormViewOpen(true);
  }

  function handleProofFileUpload(key: string, file: File | null) {
    if (!file) return;
    if (file.size > 1_800_000) {
      setError("Proof file must be under 1.8 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      setFrProofs((prev) =>
        prev.map((p) =>
          p.key === key
            ? { ...p, file_data: dataUrl, file_name: file.name, updated_at: new Date().toISOString() }
            : p,
        ),
      );
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const token = getXsrfToken();
    const extractApiError = (payload: unknown, fallback: string): string => {
      const obj = payload as {
        error?: { message?: string };
        message?: string;
        errors?: Record<string, string[]>;
      } | null;
      const fieldMsg = obj?.errors ? Object.values(obj.errors).flat()[0] : undefined;
      return obj?.error?.message || fieldMsg || obj?.message || fallback;
    };

    try {
      const parsedRadiusKm =
        serviceRadiusKm.trim() !== "" && Number.isFinite(Number(serviceRadiusKm)) && Number(serviceRadiusKm) > 0
          ? Number(serviceRadiusKm)
          : null;
      const parsedPincodes = parsePincodesToArray(serviceablePincodes);
      const parsedMaxConcurrent =
        maxConcurrentOrders.trim() !== "" &&
        Number.isFinite(Number(maxConcurrentOrders)) &&
        Number(maxConcurrentOrders) >= 1
          ? Math.floor(Number(maxConcurrentOrders))
          : null;
      const parsedPriority =
        onlineRoutingPriority.trim() !== "" && Number.isFinite(Number(onlineRoutingPriority))
          ? Math.min(999, Math.max(1, Math.floor(Number(onlineRoutingPriority))))
          : 100;

      // Editing an existing franchise
      if (editingStore?.is_franchise && editingStore.franchise) {
        const branchPayload = {
          name,
          code: code ? code.toUpperCase().trim() : undefined,
          public_slug: publicSlug ? publicSlug.toLowerCase().trim() : undefined,
          contact_phone: contactPhone || null,
          contact_email: contactEmail || null,
          gstin: (frGstin || gstin) ? (frGstin || gstin).toUpperCase().trim() : null,
          address_line: addressLine || null,
          city: city || null,
          state_code: normalizeGstStateCode(stateCode) || null,
          pincode: pincode || null,
          lat: frLatitude ? Number(frLatitude) : Number.isFinite(branchLat) ? branchLat : null,
          lng: frLongitude ? Number(frLongitude) : Number.isFinite(branchLng) ? branchLng : null,
          timezone,
          is_default: false,
          accepts_online_orders: acceptsOnlineOrders,
          service_radius_km: parsedRadiusKm,
          delivery_radius_km: parsedRadiusKm,
          serviceable_pincodes: parsedPincodes,
          max_concurrent_orders: parsedMaxConcurrent,
          online_routing_priority: parsedPriority,
        };
        await fetch(`/api/v1/stores/${editingStore.id}`, {
          method: "PUT",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
          body: JSON.stringify(branchPayload),
        });

        const frPayload: Record<string, unknown> = {
          owner_name: frOwnerName,
          owner_phone: frOwnerPhone || null,
          legal_entity_name: frLegalEntity || frOwnerName,
          gstin: frGstin || gstin || null,
          pan_number: frPan || null,
          aadhaar_or_gov_id: frGovId || null,
          trade_license_number: frTradeLicense || null,
          franchise_plan_id: frPlanId || null,
          billing_cycle: frBillingCycle,
          plan_fee_rupees: Number(frPlanFeeRupees) || 0,
          setup_fee_rupees: Number(frSetupFeeRupees) || 0,
          security_deposit_rupees: Number(frDepositRupees) || 0,
          royalty_percent: Number(frRoyaltyPercent) || 0,
          latitude: frLatitude ? Number(frLatitude) : null,
          longitude: frLongitude ? Number(frLongitude) : null,
          territory_name: frTerritoryName || null,
          territory_radius_km: Number(frTerritoryRadius) || 5,
          agreement_start_date: frStartDate || null,
          agreement_end_date: frEndDate || null,
          proofs: frProofs,
          notes: frNotes || null,
        };
        if (frOwnerPassword.trim().length >= 6) {
          frPayload.owner_password = frOwnerPassword.trim();
        }

        const res = await fetch(`/api/v1/franchises/${editingStore.franchise.id}`, {
          method: "PUT",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
          body: JSON.stringify(frPayload),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setError(extractApiError(body, "Could not update franchise."));
          return;
        }
        setNotice(`Franchise "${name}" updated successfully.`);
        setFormViewOpen(false);
        await loadBranchesAndFranchises();
        return;
      }

      // Enrolling a NEW franchise OR Converting an existing branch into a franchise
      if (franchiseModeEnabled) {
        if (!frOwnerName.trim() || !frOwnerEmail.trim() || frOwnerPassword.trim().length < 6) {
          setError("Enter Franchise Partner Name, Login Email, and Portal Password (min 6 characters).");
          return;
        }
        const enrollPayload = {
          store_id: editingStore ? editingStore.id : undefined,
          name,
          code: code ? code.toUpperCase().trim() : undefined,
          public_slug: publicSlug ? publicSlug.toLowerCase().trim() : undefined,
          contact_phone: contactPhone || frOwnerPhone || null,
          contact_email: contactEmail || frOwnerEmail || null,
          gstin: gstin ? gstin.toUpperCase().trim() : null,
          address_line: addressLine || null,
          city: city || null,
          state_code: normalizeGstStateCode(stateCode) || null,
          pincode: pincode || null,
          timezone,
          owner_name: frOwnerName.trim(),
          owner_email: frOwnerEmail.trim(),
          owner_password: frOwnerPassword,
          owner_phone: frOwnerPhone || contactPhone || null,
          legal_entity_name: frLegalEntity || frOwnerName.trim(),
          franchise_gstin: (frGstin || gstin) ? (frGstin || gstin).toUpperCase().trim() : null,
          pan_number: frPan || null,
          aadhaar_or_gov_id: frGovId || null,
          trade_license_number: frTradeLicense || null,
          franchise_plan_id: frPlanId || null,
          billing_cycle: frBillingCycle,
          plan_fee_rupees: Number(frPlanFeeRupees) || 0,
          setup_fee_rupees: Number(frSetupFeeRupees) || 0,
          security_deposit_rupees: Number(frDepositRupees) || 0,
          royalty_percent: Number(frRoyaltyPercent) || 0,
          latitude: frLatitude ? Number(frLatitude) : null,
          longitude: frLongitude ? Number(frLongitude) : null,
          territory_name: frTerritoryName || (city ? `${city} Zone` : name),
          territory_radius_km: Number(frTerritoryRadius) || 5,
          agreement_start_date: frStartDate || null,
          agreement_end_date: frEndDate || null,
          proofs: frProofs,
          notes: frNotes || null,
          copy_catalog: frCopyCatalog,
          generate_initial_invoice: frGenerateInvoice,
        };

        const res = await fetch("/api/v1/franchises/enroll", {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
          body: JSON.stringify(enrollPayload),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setError(extractApiError(body, "Could not enroll franchise."));
          return;
        }
        setNotice(
          `Franchise ${body?.data?.franchise_code || ""} enrolled! Partner portal login created for ${frOwnerEmail.trim()}.`,
        );
        setFormViewOpen(false);
        await loadBranchesAndFranchises();
        return;
      }

      // Standard non-franchise branch create / edit
      const payload = {
        name,
        code: code ? code.toUpperCase().trim() : undefined,
        public_slug: publicSlug ? publicSlug.toLowerCase().trim() : undefined,
        contact_phone: contactPhone || null,
        contact_email: contactEmail || null,
        gstin: gstin ? gstin.toUpperCase().trim() : null,
        address_line: addressLine || null,
        city: city || null,
        state_code: normalizeGstStateCode(stateCode) || null,
        pincode: pincode || null,
        lat: Number.isFinite(branchLat) ? branchLat : null,
        lng: Number.isFinite(branchLng) ? branchLng : null,
        timezone,
        is_default: isDefault,
        legal_entity_id: legalEntityId || null,
        primary_warehouse_id: primaryWarehouseId || null,
        secondary_warehouse_id: secondaryWarehouseId || null,
        accepts_online_orders: acceptsOnlineOrders,
        service_radius_km: parsedRadiusKm,
        delivery_radius_km: parsedRadiusKm,
        serviceable_pincodes: parsedPincodes,
        max_concurrent_orders: parsedMaxConcurrent,
        online_routing_priority: parsedPriority,
      };

      const url = editingStore ? `/api/v1/stores/${editingStore.id}` : "/api/v1/stores";
      const method = editingStore ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(body, "Could not save location."));
        return;
      }

      notify.success(editingStore ? `Location "${name}" updated.` : `Location "${name}" created.`);
      setFormViewOpen(false);
      await loadBranchesAndFranchises();
    } catch {
      setError("An error occurred while communicating with the server.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(store: StoreBranch) {
    const confirmed = await confirmAction({
      title: "Delete location?",
      message: `Are you sure you want to delete location "${store.name}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;

    const token = getXsrfToken();
    try {
      const res = await fetch(`/api/v1/stores/${store.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": token,
        },
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        notify.error(body?.error?.message ?? "Could not delete this location.");
        return;
      }

      notify.success(`Location "${store.name}" deleted.`);
      await loadBranchesAndFranchises();
    } catch {
      notify.error("Error deleting location.");
    }
  }

  async function handleSwitchActive(store: StoreBranch) {
    setSwitchingId(store.id);
    try {
      const token = getXsrfToken();
      await fetch(`/api/v1/stores/${store.id}/switch`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
      });

      await loadBranchesAndFranchises();
      window.location.reload();
    } finally {
      setSwitchingId(null);
    }
  }

  async function handleImpersonateFranchise(franchiseId: string) {
    setImpersonatingId(franchiseId);
    try {
      const res = await fetch(`/api/v1/franchises/${franchiseId}/impersonate`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getXsrfToken(),
        },
        body: "{}",
      });
      const body = (await res.json()) as { data?: { portal_url?: string } };
      if (res.ok && body.data?.portal_url) {
        window.location.href = body.data.portal_url;
      }
    } finally {
      setImpersonatingId(null);
    }
  }

  function storefrontPath(store: StoreBranch): string {
    return `/store/${encodeURIComponent(store.public_slug || store.code)}`;
  }

  const retailStoreCount = useMemo(
    () =>
      stores.filter(
        (s) => !s.is_franchise && s.location_role !== "warehouse" && s.location_role !== "dark_store",
      ).length,
    [stores],
  );
  const warehouseCount = useMemo(
    () =>
      stores.filter(
        (s) => !s.is_franchise && (s.location_role === "warehouse" || s.location_role === "dark_store"),
      ).length,
    [stores],
  );

  const filteredStores = useMemo(() => {
    return stores.filter((s) => {
      const isWh = s.location_role === "warehouse" || s.location_role === "dark_store";
      if (isFranchiseOnly && !s.is_franchise) return false;
      if (isBranchesOnly && (s.is_franchise || isWh)) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase().trim();
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.city && s.city.toLowerCase().includes(q)) ||
        (s.contact_phone && s.contact_phone.toLowerCase().includes(q)) ||
        (s.contact_email && s.contact_email.toLowerCase().includes(q)) ||
        (s.address_line && s.address_line.toLowerCase().includes(q)) ||
        (s.franchise?.franchise_code && s.franchise.franchise_code.toLowerCase().includes(q)) ||
        (s.franchise?.owner_name && s.franchise.owner_name.toLowerCase().includes(q)) ||
        (s.franchise?.owner_email && s.franchise.owner_email.toLowerCase().includes(q))
      );
    });
  }, [stores, isFranchiseOnly, isBranchesOnly, search]);

  const totalPages = Math.max(1, Math.ceil(filteredStores.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedStores = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredStores.slice(start, start + pageSize);
  }, [filteredStores, safePage]);

  const activeTakingOrdersCount = useMemo(
    () => stores.filter((s) => s.status === "active" || s.orders_count > 0).length,
    [stores],
  );
  const franchisesCount = useMemo(() => stores.filter((s) => s.is_franchise).length, [stores]);
  const limitReached = stats.total_locations >= stats.plan_limit;

  if (!roleChecked) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="h-72 animate-pulse rounded-2xl border border-line bg-surface" />
      </div>
    );
  }

  if (isOrganization && orgScopeTab === "member_outlets") {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5">
          <div className="text-[12.5px] font-medium text-muted">Organization Multi-Store View</div>
          <div className="inline-flex rounded-xl border border-line bg-surface-muted/60 p-1">
            <button
              type="button"
              onClick={() => setOrgScopeTab("branches")}
              className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-muted hover:text-ink cursor-pointer"
            >
              Branches &amp; Franchises ({stores.length})
            </button>
            <button
              type="button"
              onClick={() => setOrgScopeTab("member_outlets")}
              className="rounded-lg bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink shadow-2xs cursor-pointer"
            >
              Organization Member Stores
            </button>
          </div>
        </div>
        <OrganizationStoresManager initialView={viewMode} />
      </div>
    );
  }

  // Inline full-page Edit / Create view (supports Standard Branch Mode & Franchise Mode)
  if (formViewOpen) {
    const resolvedStateName =
      INDIAN_GST_STATES.find((s) => s.code === stateCode)?.name ?? stateCode;
    const formattedAddress = [addressLine, city, resolvedStateName, pincode].filter(Boolean).join(", ");
    const mapPreviewUrl = buildOsmEmbedUrl(
      frLatitude ? Number(frLatitude) : null,
      frLongitude ? Number(frLongitude) : null,
    );

    return (
      <form onSubmit={handleSave} className="space-y-6 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setFormViewOpen(false)}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink cursor-pointer"
          >
            <ArrowLeft size={14} />
            {isFranchiseOnly ? "All Franchises" : "Locations"}
          </button>
        </div>

        {/* Top Location Hero Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex size-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm ${
                franchiseModeEnabled ? "bg-[#ea580c]" : "bg-amber-500"
              }`}
            >
              {franchiseModeEnabled ? <Award size={22} /> : isDefault ? <Star size={22} /> : <Store size={22} />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] font-semibold tracking-tight text-ink leading-tight">
                  {editingStore ? name || editingStore.name : name || (franchiseModeEnabled ? "New franchise location" : "New location")}
                </h1>
                {franchiseModeEnabled ? (
                  <span className="inline-flex items-center rounded-md border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#ea580c]">
                    {convertingExistingBranch ? "Convert Branch → Franchise" : "Franchise Storefront"}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-[13px] text-muted">
                {convertingExistingBranch
                  ? `Convert existing branch "${editingStore?.name}" into an independent franchise with partner portal credentials.`
                  : franchiseModeEnabled
                    ? "Provision a separate franchise store location, commercial plan, territory map, and dedicated Franchise Partner Portal login."
                    : editingStore
                      ? `Update ${editingStore.name}.`
                      : "Add a new retail branch or store location."}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {franchiseModeEnabled ? (
              <button
                type="button"
                onClick={() => setPlansModalOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
              >
                <Layers size={14} className="text-[#ea580c]" />
                Manage Franchise Plans
              </button>
            ) : null}
            <Link
              href="/pos-terminals"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Monitor size={14} className="text-muted" />
              Terminals
            </Link>
          </div>
        </div>

        {/* Two Column Main Body */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_330px] items-start">
          {/* Left Form Cards */}
          <div className="space-y-5">
            {/* Location details card */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex items-start gap-3 pb-1">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                  <Store size={16} />
                </div>
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">
                    {franchiseModeEnabled ? "Franchise Outlet & Location Details" : "Location details"}
                  </h2>
                  <p className="text-[12.5px] text-muted">Name, branch address, identifiers, and public storefront slug for this outlet.</p>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-ink">
                    {franchiseModeEnabled ? "Franchise Store Name" : "Location name"} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={franchiseModeEnabled ? "e.g. Koramangala Franchise Hub" : "e.g. Indiranagar Flagship"}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">Branch code</label>
                    <input
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder={franchiseModeEnabled ? "e.g. FRBLR1" : "e.g. BLR01"}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] uppercase font-mono text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">Public storefront slug</label>
                    <div className="flex h-10 items-center overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
                      <span className="border-r border-line bg-surface-muted/60 px-3 py-2 text-[12px] font-mono text-muted">
                        /store/
                      </span>
                      <input
                        value={publicSlug}
                        onChange={(e) => setPublicSlug(e.target.value)}
                        placeholder="koramangala-franchise"
                        className="h-full w-full bg-transparent px-3 text-[13.5px] font-mono text-ink outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-ink">Street Address</label>
                  <textarea
                    rows={2}
                    value={addressLine}
                    onChange={(e) => setAddressLine(e.target.value)}
                    placeholder="Shop number, street, landmark..."
                    className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">City</label>
                    <input
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="e.g. Mumbai / Bengaluru"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">GST State Code</label>
                    <select
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    >
                      <option value="">Select state...</option>
                      {INDIAN_GST_STATES.map((st) => (
                        <option key={st.code} value={st.code}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">Pincode</label>
                    <input
                      value={pincode}
                      onChange={(e) => setPincode(e.target.value)}
                      placeholder="560038"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-mono text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-ink">Branch GSTIN</label>
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                    placeholder="Optional tax registration (e.g. 29AAAAA0000A1Z5)"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] uppercase font-mono text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>

                {!franchiseModeEnabled ? (
                  <div className="space-y-2.5 rounded-xl border border-line bg-surface-muted/30 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[12.5px] font-semibold text-ink">Pin Location on Map</div>
                        <p className="text-[11px] text-muted">Click map or drag pin to save exact latitude &amp; longitude for this location.</p>
                      </div>
                      <div className="flex items-center gap-2 text-[11.5px] font-mono">
                        <input
                          type="number"
                          step="0.000001"
                          value={branchLat}
                          onChange={(e) => setBranchLat(Number(e.target.value) || 0)}
                          className="h-8 w-28 rounded-lg border border-line bg-surface px-2 text-ink outline-none focus:border-accent"
                          aria-label="Latitude"
                        />
                        <input
                          type="number"
                          step="0.000001"
                          value={branchLng}
                          onChange={(e) => setBranchLng(Number(e.target.value) || 0)}
                          className="h-8 w-28 rounded-lg border border-line bg-surface px-2 text-ink outline-none focus:border-accent"
                          aria-label="Longitude"
                        />
                      </div>
                    </div>
                    <PinMap
                      lat={branchLat}
                      lng={branchLng}
                      editable
                      className="h-44 w-full"
                      onChange={({ lat, lng }) => {
                        setBranchLat(lat);
                        setBranchLng(lng);
                      }}
                    />
                  </div>
                ) : null}
              </div>

              <div className="border-t border-line pt-5">
                <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Outlet Contact</div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">Phone</label>
                    <input
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">Outlet Email</label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="outlet@store.com"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent"
                    />
                  </div>
                </div>
              </div>

              {!franchiseModeEnabled ? (
                <div className="border-t border-line pt-5">
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Legal Entity &amp; Supplying Warehouse Mapping
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Legal Entity</label>
                      <select
                        value={legalEntityId}
                        onChange={(e) => setLegalEntityId(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                      >
                        <option value="">Not linked</option>
                        {legalEntities.map((le) => (
                          <option key={le.id} value={le.id}>
                            {le.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Primary Warehouse</label>
                      <select
                        value={primaryWarehouseId}
                        onChange={(e) => setPrimaryWarehouseId(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                      >
                        <option value="">Not mapped</option>
                        {stores
                          .filter((s) => (s.location_role === "warehouse" || s.location_role === "dark_store") && s.id !== editingStore?.id)
                          .map((wh) => (
                            <option key={wh.id} value={wh.id}>
                              {wh.name} ({wh.code})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Secondary Warehouse</label>
                      <select
                        value={secondaryWarehouseId}
                        onChange={(e) => setSecondaryWarehouseId(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                      >
                        <option value="">Not mapped</option>
                        {stores
                          .filter((s) => s.location_role === "warehouse" && s.id !== editingStore?.id && s.id !== primaryWarehouseId)
                          .map((wh) => (
                            <option key={wh.id} value={wh.id}>
                              {wh.name} ({wh.code})
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Online Routing & Delivery Capacity Card */}
            {!franchiseModeEnabled || Boolean(editingStore?.is_franchise) ? (
              <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                      <Route size={16} />
                    </div>
                    <div>
                      <h2 className="text-[15px] font-semibold text-ink">
                        Online Routing &amp; Delivery Capacity
                      </h2>
                      <p className="text-[12.5px] text-muted">
                        Used by Proximity &amp; Smart Auto routing to decide when this store should fulfill incoming online orders.
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                    Smart Auto Ready
                  </span>
                </div>

                {/* Accepts Online Orders Toggle */}
                <div
                  onClick={() => setAcceptsOnlineOrders((prev) => !prev)}
                  className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-line bg-surface-muted/35 p-4 transition hover:bg-surface-muted/60"
                >
                  <div>
                    <div className="text-[13.5px] font-semibold text-ink">Accepts Online Orders</div>
                    <div className="text-[12px] text-muted">
                      Turn OFF to keep this branch walk-in POS only and exclude it from automatic online routing.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={acceptsOnlineOrders}
                    aria-label="Accepts Online Orders"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAcceptsOnlineOrders((prev) => !prev);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                      acceptsOnlineOrders ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                        acceptsOnlineOrders ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">
                      Service Radius (km)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      step="0.5"
                      value={serviceRadiusKm}
                      onChange={(e) => setServiceRadiusKm(e.target.value)}
                      placeholder="e.g., 6"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <p className="mt-1 text-[11px] text-muted">Blank = no distance limit.</p>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">
                      Max Concurrent Active Orders
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      step="1"
                      value={maxConcurrentOrders}
                      onChange={(e) => setMaxConcurrentOrders(e.target.value)}
                      placeholder="Unlimited"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <p className="mt-1 text-[11px] text-muted">Overflow shifts to next nearest location.</p>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">
                      Routing Priority
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="999"
                      step="1"
                      value={onlineRoutingPriority}
                      onChange={(e) => setOnlineRoutingPriority(e.target.value)}
                      placeholder="100"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                    <p className="mt-1 text-[11px] text-muted">1–999 · Lower wins tie-breaks.</p>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-ink">
                    Serviceable Pincodes
                  </label>
                  <input
                    type="text"
                    value={serviceablePincodes}
                    onChange={(e) => setServiceablePincodes(e.target.value)}
                    placeholder="560038, 560008"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <p className="mt-1 text-[11px] text-muted">
                    Comma-separated postal codes served by this branch. Leave blank to rely on GPS distance radius.
                  </p>
                </div>

                {!franchiseModeEnabled ? (
                  <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">
                        Latitude (GPS)
                      </label>
                      <input
                        type="number"
                        step="0.000001"
                        value={branchLat}
                        onChange={(e) => setBranchLat(Number(e.target.value) || 0)}
                        placeholder="12.9716"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">
                        Longitude (GPS)
                      </label>
                      <input
                        type="number"
                        step="0.000001"
                        value={branchLng}
                        onChange={(e) => setBranchLng(Number(e.target.value) || 0)}
                        placeholder="77.5946"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* FRANCHISE MODE CARDS */}
            {franchiseModeEnabled ? (
              <>
                {/* Card 1: Franchise Partner & Portal Credentials */}
                <div className="rounded-2xl border border-orange-200/90 bg-surface p-5 sm:p-6 shadow-2xs space-y-5 dark:border-orange-900/50">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#ea580c] border border-orange-200">
                        <KeyRound size={16} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink">Franchise Taker &amp; Portal Login Credentials</h2>
                        <p className="text-[12.5px] text-muted">
                          The email &amp; password entered here become the login credentials for the dedicated Franchise Taker Portal (`/franchise-portal`).
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">
                        Franchise Partner Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        required={franchiseModeEnabled}
                        value={frOwnerName}
                        onChange={(e) => setFrOwnerName(e.target.value)}
                        placeholder="e.g. Vikram Mehta"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Legal Entity / Firm Name</label>
                      <input
                        value={frLegalEntity}
                        onChange={(e) => setFrLegalEntity(e.target.value)}
                        placeholder="e.g. Mehta Retail Ventures LLP"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">
                        Portal Login Email <span className="text-rose-500">*</span>
                      </label>
                      <input
                        required={franchiseModeEnabled}
                        type="email"
                        disabled={Boolean(editingStore?.is_franchise)}
                        value={frOwnerEmail}
                        onChange={(e) => setFrOwnerEmail(e.target.value)}
                        placeholder="partner@franchise.in"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-[#ea580c] disabled:bg-surface-muted/60"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">
                        {editingStore?.is_franchise ? "Reset Password (optional)" : "Portal Password *"}
                      </label>
                      <input
                        required={franchiseModeEnabled && !editingStore?.is_franchise}
                        type="password"
                        minLength={6}
                        value={frOwnerPassword}
                        onChange={(e) => setFrOwnerPassword(e.target.value)}
                        placeholder={editingStore?.is_franchise ? "Leave blank to keep existing" : "Min 6 characters"}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Partner Mobile</label>
                      <input
                        value={frOwnerPhone}
                        onChange={(e) => setFrOwnerPhone(e.target.value)}
                        placeholder="+91 98765 00000"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                  </div>
                </div>

                {/* Card 2: Franchise Plan & Commercial Terms */}
                <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-[#ea580c] border border-orange-200">
                        <Layers size={16} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink">Franchise Plan &amp; Commercial Terms</h2>
                        <p className="text-[12.5px] text-muted">
                          Select a monthly or yearly franchise plan, royalty share, and agreement dates.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPlansModalOpen(true)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-[#ea580c] hover:bg-orange-50 cursor-pointer"
                    >
                      <Plus size={13} />
                      Create / Edit Plans
                    </button>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Select Franchise Plan</label>
                      <select
                        value={frPlanId}
                        onChange={(e) => applyPlanSelection(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      >
                        <option value="">Custom Commercial Terms</option>
                        {franchisePlans.map((plan) => (
                          <option key={plan.id} value={plan.id}>
                            {plan.name} ({plan.billing_cycle} · {formatInrFromPaise(plan.price_paise)} · {(plan.royalty_bps / 100).toFixed(1)}% royalty)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Billing Cycle</label>
                      <select
                        value={frBillingCycle}
                        onChange={(e) => setFrBillingCycle(e.target.value as "monthly" | "yearly" | "quarterly")}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      >
                        <option value="monthly">Monthly</option>
                        <option value="quarterly">Quarterly</option>
                        <option value="yearly">Yearly</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-4">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Recurring Fee (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={frPlanFeeRupees}
                        onChange={(e) => setFrPlanFeeRupees(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Setup Fee (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={frSetupFeeRupees}
                        onChange={(e) => setFrSetupFeeRupees(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Security Deposit (₹)</label>
                      <input
                        type="number"
                        min="0"
                        value={frDepositRupees}
                        onChange={(e) => setFrDepositRupees(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Sales Royalty (%)</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.25"
                        value={frRoyaltyPercent}
                        onChange={(e) => setFrRoyaltyPercent(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Agreement Start Date</label>
                      <DatePicker
                        value={frStartDate}
                        onChange={setFrStartDate}
                        placeholder="Select start date"
                        triggerClassName="h-10 text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Agreement End Date</label>
                      <DatePicker
                        value={frEndDate}
                        onChange={setFrEndDate}
                        placeholder="Select end date"
                        triggerClassName="h-10 text-[13px]"
                      />
                    </div>
                  </div>

                  {!editingStore?.is_franchise ? (
                    <div className="grid gap-3 sm:grid-cols-2 pt-1">
                      {!editingStore ? (
                        <label className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-muted/35 p-3 text-[12.5px] text-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={frCopyCatalog}
                            onChange={(e) => setFrCopyCatalog(e.target.checked)}
                            className="size-4 accent-[#ea580c]"
                          />
                          <span>Copy store product catalog &amp; prices into franchise branch</span>
                        </label>
                      ) : null}
                      <label className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-muted/35 p-3 text-[12.5px] text-ink cursor-pointer">
                        <input
                          type="checkbox"
                          checked={frGenerateInvoice}
                          onChange={(e) => setFrGenerateInvoice(e.target.checked)}
                          className="size-4 accent-[#ea580c]"
                        />
                        <span>Auto-generate onboarding &amp; first-cycle invoice</span>
                      </label>
                    </div>
                  ) : null}
                </div>

                {/* Card 3: Location Map & Territory */}
                <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-[#ea580c] border border-line">
                        <MapPin size={16} />
                      </div>
                      <div>
                        <h2 className="text-[15px] font-semibold text-ink">Territory Map &amp; Geo-Coordinates</h2>
                        <p className="text-[12.5px] text-muted">Pin exact franchise coordinates and define protected territory radius.</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CITY_COORDINATE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setFrLatitude(String(preset.lat));
                          setFrLongitude(String(preset.lng));
                          if (!city) setCity(preset.city);
                          if (!stateCode) setStateCode(normalizeGstStateCode(preset.state));
                          if (!frTerritoryName) setFrTerritoryName(preset.label);
                        }}
                        className="rounded-lg border border-line bg-surface-muted/50 px-2.5 py-1 text-[11.5px] font-medium text-ink hover:border-[#ea580c] cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Territory / Zone Name</label>
                      <input
                        value={frTerritoryName}
                        onChange={(e) => setFrTerritoryName(e.target.value)}
                        placeholder="e.g. Koramangala 4th Block Zone"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Latitude</label>
                      <input
                        value={frLatitude}
                        onChange={(e) => setFrLatitude(e.target.value)}
                        placeholder="12.9716"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Longitude</label>
                      <input
                        value={frLongitude}
                        onChange={(e) => setFrLongitude(e.target.value)}
                        placeholder="77.5946"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3 items-center">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Protected Territory Radius (km)</label>
                      <input
                        type="number"
                        min="0.5"
                        max="500"
                        step="0.5"
                        value={frTerritoryRadius}
                        onChange={(e) => setFrTerritoryRadius(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div className="sm:col-span-2 text-[12px] text-muted">
                      Map preview updates live as you enter coordinates or choose a preset city hub.
                    </div>
                  </div>

                  {mapPreviewUrl ? (
                    <div className="overflow-hidden rounded-xl border border-line">
                      <iframe title="Branch Location Preview" src={mapPreviewUrl} className="h-56 w-full border-0" />
                    </div>
                  ) : null}
                </div>

                {/* Card 4: KYC & Compliance Proofs */}
                <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-[#ea580c] border border-line">
                      <FileCheck2 size={16} />
                    </div>
                    <div>
                      <h2 className="text-[15px] font-semibold text-ink">KYC, Tax Registration &amp; Agreement Proofs</h2>
                      <p className="text-[12.5px] text-muted">
                        Record partner ID numbers and upload required compliance proof documents.
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Partner GSTIN</label>
                      <input
                        value={frGstin}
                        onChange={(e) => setFrGstin(e.target.value)}
                        placeholder="29ABCDE1234F1Z5"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] uppercase text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">PAN Number</label>
                      <input
                        value={frPan}
                        onChange={(e) => setFrPan(e.target.value)}
                        placeholder="ABCDE1234F"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] uppercase text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Aadhaar / Gov ID</label>
                      <input
                        value={frGovId}
                        onChange={(e) => setFrGovId(e.target.value)}
                        placeholder="XXXX-XXXX-1234"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Trade License #</label>
                      <input
                        value={frTradeLicense}
                        onChange={(e) => setFrTradeLicense(e.target.value)}
                        placeholder="TL-2026-8901"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[12.5px] text-ink outline-none focus:border-[#ea580c]"
                      />
                    </div>
                  </div>

                  <div className="space-y-3">
                    {frProofs.map((proof) => (
                      <div
                        key={proof.key}
                        className="grid gap-3 rounded-xl border border-line bg-surface-muted/30 p-3.5 sm:grid-cols-[1.2fr_1fr_auto_auto] sm:items-center"
                      >
                        <div>
                          <div className="text-[13px] font-semibold text-ink">{proof.label}</div>
                          {proof.file_name ? (
                            <div className="mt-0.5 text-[11px] font-medium text-emerald-700 truncate">
                              Attached: {proof.file_name}
                            </div>
                          ) : null}
                        </div>
                        <input
                          value={proof.document_number}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFrProofs((prev) =>
                              prev.map((item) => (item.key === proof.key ? { ...item, document_number: val } : item)),
                            );
                          }}
                          placeholder="Document number / URL"
                          className="h-9 rounded-lg border border-line bg-surface px-3 font-mono text-[12px] text-ink outline-none focus:border-[#ea580c]"
                        />
                        <label className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-surface-muted cursor-pointer">
                          <Upload size={13} />
                          <span>{proof.file_data ? "Replace" : "Upload"}</span>
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            className="hidden"
                            onChange={(e) => handleProofFileUpload(proof.key, e.target.files?.[0] ?? null)}
                          />
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={proof.verified}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setFrProofs((prev) =>
                                prev.map((item) => (item.key === proof.key ? { ...item, verified: checked } : item)),
                              );
                            }}
                            className="size-4 accent-[#ea580c]"
                          />
                          Verified
                        </label>
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Onboarding Notes</label>
                    <textarea
                      rows={2}
                      value={frNotes}
                      onChange={(e) => setFrNotes(e.target.value)}
                      placeholder="Special franchise terms, hardware package, signage notes..."
                      className="w-full rounded-xl border border-line bg-surface p-3 text-[13px] text-ink outline-none focus:border-[#ea580c]"
                    />
                  </div>
                </div>
              </>
            ) : null}

            {/* Timezone & default card */}
            {!franchiseModeEnabled || !convertingExistingBranch ? (
              <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
                <div className="flex items-start gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                    <Clock size={16} />
                  </div>
                  <div>
                    <h2 className="text-[15px] font-semibold text-ink">Timezone &amp; default</h2>
                    <p className="text-[12.5px] text-muted">Local time for schedules and reporting.</p>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-ink">Timezone</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent"
                  >
                    {TIMEZONE_OPTIONS.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                    {!TIMEZONE_OPTIONS.includes(timezone) ? <option value={timezone}>{timezone}</option> : null}
                  </select>
                </div>

                {!franchiseModeEnabled ? (
                  <div
                    onClick={() => setIsDefault((prev) => !prev)}
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-line bg-surface-muted/35 p-4 transition hover:bg-surface-muted/60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                        <Star size={17} />
                      </div>
                      <div>
                        <div className="text-[13.5px] font-semibold text-ink">Set as default location</div>
                        <div className="text-[12px] text-muted">Used automatically when no other branch is selected in POS.</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isDefault}
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsDefault((prev) => !prev);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors ${
                        isDefault ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`inline-block size-5 transform rounded-full bg-white shadow-xs transition-transform ${
                          isDefault ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Right Sticky Preview Column */}
          <div className="space-y-3 lg:sticky lg:top-6">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Live Preview</div>

              <div className="flex items-center gap-3">
                <div
                  className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-2xs ${
                    franchiseModeEnabled ? "bg-[#ea580c]" : "bg-amber-500"
                  }`}
                >
                  {franchiseModeEnabled ? <Award size={18} /> : isDefault ? <Star size={18} /> : <Store size={18} />}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-semibold text-ink">
                    {name.trim() || (franchiseModeEnabled ? "Untitled franchise" : "Untitled location")}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    {franchiseModeEnabled ? (
                      <span className="inline-flex items-center gap-1 rounded bg-orange-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#ea580c] border border-orange-200">
                        FRANCHISE
                      </span>
                    ) : isDefault ? (
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-amber-600 dark:text-amber-400">
                        <Star size={11} />
                        Default
                      </span>
                    ) : (
                      <span className="text-[11.5px] text-muted">Branch location</span>
                    )}
                    {code ? <span className="font-mono text-[11px] text-muted">· {code.toUpperCase()}</span> : null}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 border-t border-line pt-3.5 text-[12.5px] text-muted">
                <div className="flex items-start gap-2">
                  <MapPin size={14} className="mt-0.5 shrink-0 text-faint" />
                  <span>{formattedAddress || "No address yet"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Globe size={14} className="shrink-0 text-faint" />
                  <span>
                    {timezone || "Asia/Kolkata"} · {formatLocalTime(timezone)}
                  </span>
                </div>
                {!franchiseModeEnabled ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                        acceptsOnlineOrders
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : "border-line bg-bg text-muted"
                      }`}
                    >
                      Online: {acceptsOnlineOrders ? "ON" : "OFF"}
                    </span>
                    {serviceRadiusKm.trim() ? (
                      <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                        {serviceRadiusKm} km
                      </span>
                    ) : null}
                    {maxConcurrentOrders.trim() ? (
                      <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                        Max {maxConcurrentOrders} active
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {franchiseModeEnabled ? (
                  <div className="rounded-xl border border-orange-200/80 bg-orange-50/50 p-3 space-y-1 text-[12px]">
                    <div className="font-semibold text-ink">
                      Partner: {frOwnerName || "Pending partner"}
                    </div>
                    <div className="font-mono text-[11px] text-muted truncate">
                      Login: {frOwnerEmail || "email@franchise.in"}
                    </div>
                    <div className="text-ink">
                      Fee: <span className="font-semibold">₹{Number(frPlanFeeRupees || 0).toLocaleString("en-IN")}</span> / {frBillingCycle} · Royalty {frRoyaltyPercent || 0}%
                    </div>
                  </div>
                ) : null}
              </div>

              {editingStore ? (
                <div className="border-t border-line pt-3 flex items-center gap-2">
                  <a
                    href={storefrontPath(editingStore)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                  >
                    Storefront
                    <ExternalLink size={12} />
                  </a>
                </div>
              ) : null}
            </div>

            {isFranchiseOnly ? (
              <Link
                href="/franchise-portal"
                target="_blank"
                className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <span>Franchise Partner Portal</span>
                <ExternalLink size={14} className="text-[#ea580c]" />
              </Link>
            ) : null}
          </div>
        </div>

        {/* Sticky Bottom Save Bar */}
        <div className="sticky bottom-4 z-20 flex flex-col gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${franchiseModeEnabled ? "bg-orange-50 text-[#ea580c]" : "bg-accent-soft text-accent"}`}>
              {franchiseModeEnabled ? <Award size={16} /> : <Store size={16} />}
            </div>
            <div>
              <div className="text-[13.5px] font-semibold text-ink">
                {name.trim() || (franchiseModeEnabled ? "Untitled franchise outlet" : "Untitled location")}
              </div>
              <div className="text-[12px] text-muted">
                {convertingExistingBranch
                  ? "Ready to convert this existing branch into a licensed franchise"
                  : franchiseModeEnabled
                    ? "Creates separate franchise outlet + Franchise Partner Portal account"
                    : editingStore
                      ? "Update branch details and save changes"
                      : "Ready to create this location"}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setFormViewOpen(false)}
              className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#ea580c] px-5 text-[13px] font-semibold text-white shadow-xs transition hover:bg-[#c2410c] cursor-pointer disabled:opacity-60"
            >
              {saving ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Check size={14} />
                  {convertingExistingBranch
                    ? "Enroll & Convert to Franchise"
                    : franchiseModeEnabled
                      ? editingStore?.is_franchise
                        ? "Save franchise"
                        : "Create franchise & portal"
                      : editingStore
                        ? "Save location"
                        : "Create location"}
                </>
              )}
            </button>
          </div>
        </div>

        <FranchisePlansModal
          open={plansModalOpen}
          plans={franchisePlans}
          onClose={() => setPlansModalOpen(false)}
          onChanged={loadBranchesAndFranchises}
        />
      </form>
    );
  }

  return (
    <div className="space-y-5">
      {isOrganization ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5">
          <div className="text-[12.5px] font-medium text-muted">
            Manage this organization&apos;s own branches &amp; franchises or linked member merchant stores
          </div>
          <div className="inline-flex rounded-xl border border-line bg-surface-muted/60 p-1">
            <button
              type="button"
              onClick={() => setOrgScopeTab("branches")}
              className="rounded-lg bg-surface px-3 py-1.5 text-[12px] font-semibold text-ink shadow-2xs cursor-pointer"
            >
              Branches &amp; Franchises ({stores.length})
            </button>
            <button
              type="button"
              onClick={() => setOrgScopeTab("member_outlets")}
              className="rounded-lg px-3 py-1.5 text-[12px] font-medium text-muted hover:text-ink cursor-pointer"
            >
              Organization Member Stores
            </button>
          </div>
        </div>
      ) : null}

      {/* Page Header Card */}
      <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <div
              className={`flex size-11 shrink-0 items-center justify-center rounded-2xl shadow-xs ${
                franchiseWorkspaceMode ? "bg-[#ea580c] text-white" : "bg-accent text-accent-ink"
              }`}
            >
              {franchiseWorkspaceMode ? <Award size={21} /> : <MapPin size={21} />}
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">
                {franchiseWorkspaceMode
                  ? "Franchise Locations & Partners"
                  : viewMode === "locations"
                    ? "Locations & Areas"
                    : "Locations"}
              </h1>
              <p className="mt-0.5 max-w-2xl text-[13px] leading-relaxed text-muted">
                {franchiseWorkspaceMode
                  ? "Enroll new franchise partners or convert existing branches into franchises with separate portals, plans, maps, proofs, and royalty billing."
                  : "Each branch is a retail store you serve customers from. Switching branches isolates orders, catalog counts, POS, and reports. Manage storage warehouses & in-store backrooms under Inventory → Warehouses."}
              </p>

              {/* Inline Pill Badges */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!isFranchiseOnly ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-1 text-[12px] font-medium text-ink">
                    <MapPin size={12} className="text-muted" />
                    {retailStoreCount} {retailStoreCount === 1 ? "retail store" : "retail stores"}
                  </span>
                ) : null}
                {isFranchiseOnly ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1 text-[12px] font-medium text-[#ea580c] dark:border-orange-900/60 dark:bg-orange-950/35">
                    <Award size={12} />
                    {franchisesCount} {franchisesCount === 1 ? "franchise" : "franchises"}
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[12px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300">
                  <Building2 size={12} />
                  {stats.total_locations} of {stats.plan_limit} on plan
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                  <Store size={12} />
                  {activeTakingOrdersCount} taking orders
                </span>
              </div>
            </div>
          </div>

          {/* Primary Top-Right Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {isFranchiseOnly ? (
              <Link
                href="/franchises"
                className="inline-flex h-9.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg/70 px-3.5 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted"
              >
                <Zap size={14} className="text-accent" />
                Franchise Dashboard
              </Link>
            ) : null}

            <button
              type="button"
              onClick={() => handleOpenCreate(isFranchiseOnly)}
              className={`inline-flex h-9.5 items-center gap-1.5 rounded-xl px-4 text-[13px] font-semibold shadow-xs transition cursor-pointer ${
                isFranchiseOnly
                  ? "bg-[#ea580c] text-white hover:bg-[#c2410c]"
                  : "bg-accent text-accent-ink hover:opacity-95"
              }`}
            >
              <Plus size={15} />
              {isFranchiseOnly ? "Enroll Franchise" : "Add location"}
            </button>
          </div>
        </div>

        {/* Enterprise Topology / Franchise Suite Toolbar */}
        <div className="flex flex-col gap-2.5 border-t border-line pt-3.5 sm:flex-row sm:items-center sm:justify-between">
          {!isFranchiseOnly ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Network Setup
              </span>
              <Link
                href="/branches/legal-entity"
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted"
              >
                <Building2 size={13.5} className="text-accent" />
                Legal entities
              </Link>
              <Link
                href="/warehouse"
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted"
              >
                <Warehouse size={13.5} className="text-indigo-600 dark:text-indigo-400" />
                Manage warehouses ({warehouseCount})
                <ArrowRight size={12.5} className="text-muted" />
              </Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Franchise Controls
              </span>
              <button
                type="button"
                onClick={() => setPlansModalOpen(true)}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                <Layers size={13.5} className="text-[#ea580c]" />
                Franchise Plans
              </button>
              <Link
                href="/franchise-portal"
                target="_blank"
                className="inline-flex h-8.5 items-center gap-1.5 rounded-xl border border-line bg-bg/60 px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted"
              >
                <ExternalLink size={13} className="text-muted" />
                Franchise Portal
              </Link>
            </div>
          )}
        </div>
      </div>

      {limitReached ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex items-start gap-3">
            <Info size={18} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" />
            <div>
              <div className="text-[13.5px] font-semibold text-amber-900 dark:text-amber-200">Location limit reached</div>
              <div className="text-[12.5px] text-amber-800 dark:text-amber-300/90">
                Your plan allows {stats.plan_limit} {stats.plan_limit === 1 ? "location" : "locations"}. Upgrade to add more outlets.
              </div>
            </div>
          </div>
          <Link
            href="/billing"
            className="inline-flex items-center gap-1 text-[13px] font-semibold text-amber-900 hover:underline dark:text-amber-200 shrink-0"
          >
            View plans
            <ArrowRight size={14} />
          </Link>
        </div>
      ) : null}

      {/* Main White Card Container */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Filter Tabs & Search Row */}
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            {!isFranchiseOnly ? (
              <div className="inline-flex flex-wrap items-center gap-2">
                <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface-muted/50 px-3 text-[12px] font-semibold text-ink">
                  <Store size={13.5} className="text-accent" />
                  Retail Stores ({retailStoreCount})
                </span>
                <Link
                  href="/warehouse"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-[12px] font-medium text-muted transition hover:border-accent/40 hover:text-ink"
                >
                  <Warehouse size={13.5} className="text-indigo-600 dark:text-indigo-400" />
                  <span>Warehouses under Inventory ({warehouseCount})</span>
                  <ArrowRight size={12} />
                </Link>
              </div>
            ) : null}

            <div className="relative w-full sm:w-72">
              <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={isFranchiseOnly ? "Search franchise, partner, code..." : "Search branch, city, code..."}
                className="h-9 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent"
              />
            </div>
          </div>

          <p className="text-[12px] text-muted sm:text-right">
            {isFranchiseOnly
              ? "Manage enrolled franchise partners, plans, KYC proofs, royalties, and portal communication."
              : "Select a branch to isolate dashboard, catalog, POS, and reports."}
          </p>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Location / Franchise Mark</th>
                <th className="px-4 py-3">Partner / Contact</th>
                <th className="px-4 py-3">Plan / Financials</th>
                <th className="px-4 py-3">Activity</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {loading && stores.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-muted">
                    Loading locations...
                  </td>
                </tr>
              ) : paginatedStores.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-muted">
                    No branch locations match your current filter.
                  </td>
                </tr>
              ) : (
                paginatedStores.flatMap((store) => {
                  const isCurrentActive = activeStoreId === store.id;
                  const addressSummary = [store.address_line, store.city, store.pincode].filter(Boolean).join(", ");
                  const fr = store.franchise;
                  const linkedInHouseWarehouses = stores.filter(
                    (w) =>
                      (w.location_role === "warehouse" || w.location_role === "dark_store") &&
                      ((w as any).warehouse_type === "in_store_hub" || (w as any).warehouse_kind === "in_house") &&
                      ((w as any).linked_store_id === store.id ||
                        (Array.isArray((w as any).linked_store_ids) && (w as any).linked_store_ids.includes(store.id))),
                  );
                  return [
                    <tr key={store.id} className="transition-colors hover:bg-surface-muted/35">
                      {/* LOCATION */}
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex size-10 shrink-0 items-center justify-center rounded-xl shadow-2xs ${
                              store.is_franchise
                                ? "bg-[#ea580c] text-white"
                                : store.location_role === "warehouse" || store.location_role === "dark_store"
                                  ? "bg-indigo-600 text-white"
                                  : "bg-accent text-accent-ink"
                            }`}
                          >
                            {store.is_franchise ? (
                              <Award size={17} />
                            ) : store.location_role === "warehouse" || store.location_role === "dark_store" ? (
                              <Warehouse size={17} />
                            ) : store.is_default ? (
                              <Star size={17} />
                            ) : (
                              <Store size={17} />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => (store.is_franchise && fr ? setViewFranchiseId(fr.id) : handleOpenEdit(store))}
                                className="font-semibold text-[14px] text-ink hover:text-[#ea580c] transition-colors cursor-pointer text-left"
                              >
                                {store.name}
                              </button>
                              {store.is_franchise && fr ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#ea580c] dark:border-orange-900/60 dark:bg-orange-950/40">
                                  <Award size={10} />
                                  Franchise · {fr.franchise_code}
                                </span>
                              ) : null}
                              {store.location_role === "warehouse" || store.location_role === "dark_store" ? (
                                <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-indigo-700">
                                  Warehouse
                                </span>
                              ) : null}
                              {store.is_default ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                                  <Star size={10} />
                                  Default
                                </span>
                              ) : null}
                              {isCurrentActive ? (
                                <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                                  Active Branch
                                </span>
                              ) : null}
                              {(store as BranchWithRouting).accepts_online_orders === false ? (
                                <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                                  Online OFF
                                </span>
                              ) : (store as BranchWithRouting).service_radius_km ? (
                                <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                                  {(store as BranchWithRouting).service_radius_km} km
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                              <MapPin size={11} className="shrink-0 text-faint" />
                              <span className="truncate max-w-[230px]">{addressSummary || "No address yet"}</span>
                              <span className="text-faint">·</span>
                              <span className="font-mono text-[11px]">{store.code}</span>
                            </div>
                            {linkedInHouseWarehouses.length > 0 ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                {linkedInHouseWarehouses.map((wh) => (
                                  <Link
                                    key={wh.id}
                                    href={`/warehouse?warehouse_id=${encodeURIComponent(wh.id)}`}
                                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200"
                                    title="Manage this In-Store Backroom under Inventory → Warehouses"
                                  >
                                    <Warehouse size={10} />
                                    <span>Backroom: {wh.name}</span>
                                    <ArrowRight size={9.5} />
                                  </Link>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {/* PARTNER / CONTACT */}
                      <td className="px-4 py-4">
                        {store.is_franchise && fr ? (
                          <div className="space-y-0.5 text-[12.5px]">
                            <div className="font-semibold text-ink">{fr.owner_name}</div>
                            <div className="text-[11.5px] font-mono text-muted truncate max-w-[180px]">{fr.owner_email}</div>
                            {fr.owner_phone ? <div className="text-[11.5px] text-muted">{fr.owner_phone}</div> : null}
                          </div>
                        ) : store.contact_phone || store.contact_email ? (
                          <div className="space-y-0.5 text-[12.5px] text-muted">
                            {store.contact_phone ? (
                              <div className="flex items-center gap-1.5 text-ink">
                                <Phone size={11} className="text-faint" />
                                <span>{store.contact_phone}</span>
                              </div>
                            ) : null}
                            {store.contact_email ? (
                              <div className="flex items-center gap-1.5">
                                <Mail size={11} className="text-faint" />
                                <span className="truncate max-w-[160px]">{store.contact_email}</span>
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>

                      {/* PLAN / FINANCIALS */}
                      <td className="px-4 py-4">
                        {store.is_franchise && fr ? (
                          <div className="space-y-0.5 text-[12px]">
                            <div className="font-semibold text-ink">
                              {fr.plan_name || "Custom Plan"} ({fr.billing_cycle})
                            </div>
                            <div className="text-muted">
                              {formatInrFromPaise(fr.plan_fee_paise)} · {(fr.royalty_bps / 100).toFixed(1)}% royalty
                            </div>
                            {(fr.pending_payments_paise ?? 0) > 0 ? (
                              <div className="text-[11px] font-semibold text-amber-700">
                                Pending due: {formatInrFromPaise(fr.pending_payments_paise ?? 0)}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="flex items-start gap-2">
                            <Globe size={14} className="mt-0.5 shrink-0 text-faint" />
                            <div>
                              <div className="text-[12.5px] font-medium text-ink">{store.timezone || "Asia/Kolkata"}</div>
                              <div className="text-[11.5px] text-muted">{formatLocalTime(store.timezone)}</div>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* ACTIVITY */}
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-3 text-[12.5px] text-muted">
                          <span className="inline-flex items-center gap-1" title="Orders">
                            <Store size={13} className="text-faint" />
                            <span className="font-medium text-ink">{store.orders_count}</span>
                          </span>
                          <span className="inline-flex items-center gap-1" title="POS Terminals">
                            <Monitor size={13} className="text-faint" />
                            <span className="font-medium text-ink">{store.terminals_count}</span>
                          </span>
                          <span className="inline-flex items-center gap-1" title="Staff assigned">
                            <Users size={13} className="text-faint" />
                            <span className="font-medium text-ink">{store.staff_count}</span>
                          </span>
                        </div>
                      </td>

                      {/* ACTIONS */}
                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {store.is_franchise && fr ? (
                            <button
                              type="button"
                              onClick={() => setViewFranchiseId(fr.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
                              title="View Franchise 360 details, map, payments & proofs"
                            >
                              <Eye size={12} />
                              View
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => handleOpenEdit(store)}
                            className="inline-flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent transition hover:opacity-85 cursor-pointer"
                            title="Edit location"
                          >
                            <Pencil size={13} />
                          </button>

                          {!store.is_default ? (
                            <button
                              type="button"
                              onClick={() => void handleDelete(store)}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                              title="Delete location"
                            >
                              <Trash2 size={13} />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>,
                  ];
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer & Pagination */}
        <div className="flex flex-col gap-3 border-t border-line px-5 py-3.5 text-[12.5px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <div>
            {filteredStores.length === 0
              ? "Showing 0 results"
              : `Showing ${(safePage - 1) * pageSize + 1} to ${Math.min(safePage * pageSize, filteredStores.length)} of ${filteredStores.length}`}
          </div>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-45 cursor-pointer"
            >
              <ChevronLeft size={13} />
              Previous
            </button>
            <span className="inline-flex size-8 items-center justify-center rounded-lg bg-[#ea580c] text-[12px] font-semibold text-white">
              {safePage}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-45 cursor-pointer"
            >
              Next
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>

      <FranchisePlansModal
        open={plansModalOpen}
        plans={franchisePlans}
        onClose={() => setPlansModalOpen(false)}
        onChanged={loadBranchesAndFranchises}
      />

      <Franchise360Modal
        franchiseId={viewFranchiseId}
        onClose={() => setViewFranchiseId(null)}
        onEditRequested={(storeId) => {
          const matched = stores.find((s) => s.id === storeId);
          if (matched) handleOpenEdit(matched);
        }}
        onRefreshParent={loadBranchesAndFranchises}
      />
    </div>
  );
}

export default function BranchesPage() {
  return <BranchesWorkspace lockedScope="branches" />;
}

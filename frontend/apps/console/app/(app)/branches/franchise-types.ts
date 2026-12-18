export type FranchiseProof = {
  key: string;
  label: string;
  document_number: string;
  file_data?: string | null;
  file_name?: string | null;
  verified: boolean;
  updated_at?: string;
};

export type FranchisePlan = {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  billing_cycle: "monthly" | "yearly" | "quarterly";
  price_paise: number;
  setup_fee_paise: number;
  security_deposit_paise: number;
  royalty_bps: number;
  marketing_fee_bps?: number;
  territory_radius_km: number;
  features: string[];
  is_active: boolean;
};

export type FranchiseSummary = {
  id: string;
  franchise_code: string;
  status: string;
  owner_name: string;
  owner_email: string;
  owner_phone?: string | null;
  legal_entity_name?: string | null;
  gstin?: string | null;
  pan_number?: string | null;
  aadhaar_or_gov_id?: string | null;
  trade_license_number?: string | null;
  plan_id?: string | null;
  plan_name?: string | null;
  billing_cycle: string;
  plan_fee_paise: number;
  setup_fee_paise: number;
  security_deposit_paise: number;
  royalty_bps: number;
  latitude?: number | null;
  longitude?: number | null;
  map_url?: string | null;
  territory_name?: string | null;
  territory_radius_km?: number;
  agreement_start_date?: string | null;
  agreement_end_date?: string | null;
  next_billing_date?: string | null;
  proofs?: FranchiseProof[];
  notes?: string | null;
  pending_payments_paise?: number;
  open_maintenance_count?: number;
  month_sales_paise?: number;
  estimated_royalty_paise?: number;
};

export type StoreBranch = {
  id: string;
  name: string;
  code: string;
  public_slug?: string;
  gstin?: string;
  address_line?: string;
  city?: string;
  state_code?: string;
  pincode?: string;
  timezone?: string;
  gst_pricing_mode?: string;
  is_default: boolean;
  is_franchise?: boolean;
  franchise?: FranchiseSummary | null;
  status: string;
  orders_count: number;
  terminals_count: number;
  staff_count: number;
  contact_phone?: string;
  contact_email?: string;
  storefront_url?: string;
  location_role?: "store" | "dark_store" | "warehouse";
  lat?: number | null;
  lng?: number | null;
  map_url?: string | null;
  opening_time?: string | null;
  closing_time?: string | null;
  delivery_radius_km?: number | null;
  serviceable_pincodes?: string | null;
  service_area_notes?: string | null;
  legal_entity_id?: string | null;
  legal_entity_name?: string | null;
  primary_warehouse_id?: string | null;
  primary_warehouse_name?: string | null;
  secondary_warehouse_id?: string | null;
  secondary_warehouse_name?: string | null;
  capacity?: string | null;
  format?: string | null;
  manager?: string | null;
};

export type BranchStats = {
  total_locations: number;
  franchises_count?: number;
  company_owned_count?: number;
  plan_limit: number;
  with_orders: number;
  default_location: string;
};

export type FranchisePaymentRow = {
  id: string;
  invoice_number: string;
  type: string;
  title: string;
  description?: string | null;
  period_label?: string | null;
  amount_paise: number;
  tax_paise: number;
  total_paise: number;
  status: string;
  payment_method?: string | null;
  gateway_provider?: string | null;
  gateway_reference?: string | null;
  due_date?: string | null;
  paid_at?: string | null;
  created_at: string;
};

export type FranchiseMaintenanceRow = {
  id: string;
  ticket_number: string;
  category: string;
  priority: string;
  title: string;
  description?: string | null;
  status: string;
  reported_by: string;
  assigned_to?: string | null;
  estimated_cost_paise: number;
  actual_cost_paise: number;
  scheduled_date?: string | null;
  resolved_at?: string | null;
  resolution_notes?: string | null;
  created_at: string;
};

export const DEFAULT_PROOF_SLOTS: FranchiseProof[] = [
  { key: "gov_id", label: "Government ID / Aadhaar", document_number: "", file_data: null, verified: false },
  { key: "pan", label: "PAN Card", document_number: "", file_data: null, verified: false },
  { key: "gstin", label: "GST Registration Certificate", document_number: "", file_data: null, verified: false },
  { key: "trade_license", label: "Shop / Trade License", document_number: "", file_data: null, verified: false },
  { key: "agreement", label: "Signed Franchise Agreement & Lease Proof", document_number: "", file_data: null, verified: false },
];

export const CITY_COORDINATE_PRESETS: { label: string; lat: number; lng: number; city: string; state: string }[] = [
  { label: "Bengaluru Central", lat: 12.9716, lng: 77.5946, city: "Bengaluru", state: "KA" },
  { label: "Mumbai South", lat: 19.076, lng: 72.8777, city: "Mumbai", state: "MH" },
  { label: "Delhi NCR", lat: 28.6139, lng: 77.209, city: "New Delhi", state: "DL" },
  { label: "Hyderabad", lat: 17.385, lng: 78.4867, city: "Hyderabad", state: "TS" },
  { label: "Chennai", lat: 13.0827, lng: 80.2707, city: "Chennai", state: "TN" },
  { label: "Pune", lat: 18.5204, lng: 73.8567, city: "Pune", state: "MH" },
];

export function formatInrFromPaise(paise: number): string {
  const value = (paise || 0) / 100;
  return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function buildOsmEmbedUrl(lat?: number | null, lng?: number | null): string | null {
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return null;
  const delta = 0.012;
  const minLng = (lng - delta).toFixed(5);
  const minLat = (lat - delta).toFixed(5);
  const maxLng = (lng + delta).toFixed(5);
  const maxLat = (lat + delta).toFixed(5);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLng}%2C${minLat}%2C${maxLng}%2C${maxLat}&layer=mapnik&marker=${lat.toFixed(5)}%2C${lng.toFixed(5)}`;
}

export function getXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

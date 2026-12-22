export type Item = {
  id: string;
  name: string;
  sku: string;
  mrp_paise?: number | null;
  selling_price_paise: number | null;
  cost_paise?: number;
  wholesale_paise?: number;
  min_price_paise?: number;
  gst_bps?: number;
  hsn_code?: string;
  barcode?: string | null;
  on_hand: string;
  reorder_point?: string;
  category_id?: string | null;
  sub_category_id?: string | null;
  brand_id?: string | null;
  unit_id?: string | null;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  unit?: string | null;
  unit_short?: string | null;
  online_visible?: boolean;
  is_returnable?: boolean | null;
  return_window_days?: number | null;
  is_available?: boolean;
  kiosk_visible?: boolean;
  is_popular?: boolean;
  fashion_enabled?: boolean;
  track_stock?: boolean;
  enable_batch_tracking?: boolean;
  plu_code?: string | null;
  status?: string;
  image?: string | null;
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
  translations?: Record<string, { name?: string; description?: string }> | null;
  details?: Record<string, unknown> | null;
};

export type RetailProductType = "Single" | "Variable" | "Weighted" | "Combo" | "Service";

export type OpeningAllocationInput = {
  store_id: string;
  qty: number;
  batch_number?: string;
  expiry_date?: string;
};

export type VariantDraft = {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  cost: string;
  price: string;
  mrp: string;
  attributes?: Record<string, string>;
  qty_by_loc: Record<string, string>;
  batch_number: string;
  expiry_date: string;
};

export type ComboComponentDraft = {
  store_item_id: string;
  sku: string;
  name: string;
  qty: number;
  on_hand?: number;
  cost_paise?: number;
  selling_price_paise?: number | null;
  track_stock?: boolean;
  unit_short?: string | null;
  is_service?: boolean;
};

export type CategoryRow = {
  id: string;
  name: string;
  code?: string;
  parent_id?: string | null;
  description?: string | null;
  image?: string | null;
  is_available?: boolean;
  online_visible?: boolean;
  kiosk_visible?: boolean;
  status?: string;
  sort_order?: number;
};

export type BrandRow = {
  id: string;
  name: string;
  code?: string | null;
  description?: string | null;
  image?: string | null;
  website?: string | null;
  is_available?: boolean;
  online_visible?: boolean;
  kiosk_visible?: boolean;
  status?: string;
  is_featured?: boolean;
};

export type UnitRow = {
  id: string;
  name: string;
  short_name?: string;
  base_unit_id?: string | null;
  operator?: string;
  operation_value?: string | number;
  allow_decimal?: boolean;
  status?: string;
};

export type BulkTranslateResult = {
  translated_count: number;
  skipped_count: number;
  total_count: number;
  provider?: string | null;
};

export type ProductImportSkippedRow = {
  row: number;
  sku: string;
  name: string;
  reason: string;
};

export type ProductImportResult = {
  added: number;
  updated: number;
  skipped_count: number;
  skipped: ProductImportSkippedRow[];
  warnings: string[];
  total: number;
  error_message?: string | null;
};

export type ProductImportJobProgress = {
  job_id: string;
  status: "queued" | "processing" | "completed" | "failed" | string;
  total_rows: number;
  processed_rows: number;
  progress_pct: number;
  added: number;
  updated: number;
  skipped_count: number;
  error_message?: string | null;
};

export type View =
  | "list"
  | "create"
  | "catalog"
  | "import"
  | "prices"
  | "opening"
  | "labels"
  | "categories"
  | "subcategories"
  | "brands"
  | "units";

export const TRANSLATION_LANGUAGES = [
  { code: "kn", label: "Kannada" },
  { code: "hi", label: "Hindi" },
  { code: "te", label: "Telugu" },
  { code: "ta", label: "Tamil" },
  { code: "ml", label: "Malayalam" },
  { code: "mr", label: "Marathi" },
  { code: "bn", label: "Bengali" },
  { code: "gu", label: "Gujarati" },
  { code: "ar", label: "Arabic" },
  { code: "fr", label: "French" },
  { code: "es", label: "Spanish" },
  { code: "tr", label: "Turkish" },
] as const;

export const LABEL_SETTINGS_KEY = "selfx-label-settings-v1";

export const FASHION_APPAREL_CATEGORIES = [
  "Dresses",
  "Blazers",
  "Knitwear",
  "Outerwear",
  "Shirts & Tops",
  "T-Shirts & Polos",
  "Trousers",
  "Jeans & Denim",
  "Ethnic & Sarees",
  "Activewear",
  "Jackets",
  "Shoes",
  "Accessories",
] as const;

export const FASHION_MODE_CATEGORIES = [
  "Dresses",
  "Blazers",
  "Knitwear",
  "Outerwear",
  "Trousers",
  "Casual",
  "Jackets",
  "Shoes",
  "Accessories",
] as const;

export const viewMeta: Record<View, { title: string; description: string }> = {
  create: {
    title: "Create Product",
    description:
      "Add a new product with barcode, pricing tiers, GST, stock rules, and gallery images.",
  },
  list: {
    title: "All Products",
    description:
      "Manage your store catalog, stock levels, pricing tiers, and online visibility.",
  },
  catalog: {
    title: "Shared Master Catalog",
    description:
      "Import pre-configured master products into your store with automatic retail margin.",
  },
  import: {
    title: "Import Products",
    description:
      "Upload Excel (.xlsx / .xls) or CSV spreadsheets with duplicate handling, validation, and background processing.",
  },
  prices: {
    title: "Import Prices",
    description: "Bulk update product cost and selling prices using SKU codes.",
  },
  opening: {
    title: "Opening Stock",
    description: "Set or adjust opening stock balances for your store products.",
  },
  labels: {
    title: "Print Barcode Labels",
    description:
      "Generate and print thermal or sheet barcode labels with SKU and retail price.",
  },
  categories: {
    title: "Product Categories",
    description:
      "Create and organize primary product categories for POS and online store navigation.",
  },
  subcategories: {
    title: "Sub Categories",
    description:
      "Organize deeper product hierarchies linked to parent categories.",
  },
  brands: {
    title: "Brands & Manufacturers",
    description:
      "Manage product brands, manufacturer codes, logos, and featured brand badges.",
  },
  units: {
    title: "Units of Measure",
    description:
      "Configure base units, packaging multipliers, and decimal quantity permissions.",
  },
};

export const SAMPLE_PRODUCTS_CSV = [
  "name,sku,barcode,selling_price,mrp,cost,category,sub_category,brand,unit,gst_rate,hsn,opening_stock,reorder_level,description",
  'Amul Taaza Toned Milk 1L,AMUL-MLK-1L,8901262010016,72,74,64,Dairy,Milk,Amul,pc,0,0401,48,12,"UHT Toned Milk Tetra Pack 1L"',
  '"Amul Butter, Salted 500g",AMUL-BTR-500,8901262010023,285,295,252,Dairy,Butter & Cheese,Amul,pc,12,0405,24,6,"Pasteurised salted table butter"',
  'Tata Salt Vacuum Evaporated 1kg,TATA-SLT-1KG,8904043901015,28,28,22.5,Grocery,Salt & Sugar,Tata,pc,0,2501,100,20,"Iodised vacuum evaporated salt"',
].join("\n");

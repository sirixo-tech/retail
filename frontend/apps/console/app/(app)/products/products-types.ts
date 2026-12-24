export type InventoryClassification = "company_perishable" | "company_non_food";

export type InventoryTypeOption =
  | "finished_goods"
  | "raw_material"
  | "consumable"
  | "packaging"
  | "trading_goods"
  | "service";

export type ShelfLifeUnit = "days" | "months" | "years";

export type ItemBatchSummary = {
  id: string;
  batch_number: string;
  manufacturing_date?: string | null;
  expiry_date?: string | null;
  qty_remaining: number;
  cost_paise?: number;
  markdown_price_paise?: number | null;
  markdown_pct?: number | null;
  status?: string;
};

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
  reorder_qty?: string | null;
  max_stock?: string | null;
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
  inventory_classification?: InventoryClassification | string | null;
  inventory_type?: InventoryTypeOption | string | null;
  manufacturer?: string | null;
  fssai_license_no?: string | null;
  pack_size?: string | null;
  pack_config_units?: string | null;
  packaging_type?: string | null;
  product_form?: string | null;
  selling_format?: string | null;
  shelf_life_value?: number | null;
  shelf_life_unit?: ShelfLifeUnit | string | null;
  storage_type?: string | null;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  is_subscribable?: boolean;
  subscription_discount_bps?: number | null;
  subscription_frequencies?: string[] | null;
  batches?: ItemBatchSummary[];
  plu_code?: string | null;
  status?: string;
  image?: string | null;
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
  translations?: Record<string, { name?: string; description?: string }> | null;
  details?: Record<string, unknown> | null;
};

export type SupplierOption = {
  id: string;
  name: string;
  phone?: string | null;
  gstin?: string | null;
};

export type RetailProductType = "Single" | "Variable" | "Weighted" | "Combo" | "Service";

export type OpeningAllocationInput = {
  store_id: string;
  qty: number;
  batch_number?: string;
  manufacturing_date?: string;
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
  manufacturing_date: string;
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

export const INVENTORY_TYPE_OPTIONS: Array<{ value: InventoryTypeOption; label: string }> = [
  { value: "finished_goods", label: "Finished Goods" },
  { value: "trading_goods", label: "Trading / Resale Goods" },
  { value: "raw_material", label: "Raw Material" },
  { value: "consumable", label: "Consumable" },
  { value: "packaging", label: "Packaging Material" },
  { value: "service", label: "Service" },
];

export const PACKAGING_TYPE_OPTIONS = [
  "Pouch",
  "Bottle",
  "Box",
  "Can",
  "Jar",
  "Tetra Pack",
  "Sachet",
  "Tray",
  "Blister",
  "Loose",
  "Other",
] as const;

export const PRODUCT_FORM_OPTIONS = [
  "Solid",
  "Liquid",
  "Powder",
  "Gel",
  "Paste",
  "Granules",
  "Whole",
  "Cut/Fresh",
  "Frozen",
  "Tablets/Capsules",
  "Other",
] as const;

export const SELLING_FORMAT_OPTIONS = [
  "Pre-packed Unit",
  "Loose / Counter-Weighed",
  "Multi-Pack / Bundle",
  "Case / Carton",
  "Combo",
] as const;

export const STORAGE_TYPE_OPTIONS = [
  "Ambient / Dry",
  "Chilled (2-8°C)",
  "Frozen (-18°C)",
  "Cool & Dry",
  "Controlled / Pharma",
] as const;

export const GST_STANDARD_SLABS = ["0", "0.25", "3", "5", "12", "18", "28"] as const;

export const SUBSCRIPTION_FREQUENCY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "alternate_days", label: "Alternate Days" },
  { value: "weekdays", label: "Weekdays (Mon–Fri)" },
  { value: "weekends", label: "Weekends (Sat–Sun)" },
  { value: "weekly", label: "Weekly" },
];

export const SAMPLE_PRODUCTS_CSV = [
  "name,sku,barcode,inventory_classification,inventory_type,category,sub_category,brand,manufacturer,fssai_license_no,unit,pack_size,pack_config_units,packaging_type,product_form,selling_format,storage_type,shelf_life_value,shelf_life_unit,selling_price,mrp,cost,gst_rate,cgst_rate,sgst_rate,hsn,opening_stock,reorder_level,max_stock,reorder_qty,batch_number,manufacturing_date,expiry_date,supplier,description",
  'Amul Taaza Toned Milk 1L,AMUL-MLK-1L,8901262010016,company_perishable,finished_goods,Dairy,Milk,Amul,GCMMF Ltd,10012021000071,pc,1L,12 per case,Tetra Pack,Liquid,Pre-packed Unit,Chilled (2-8°C),180,days,72,74,64,0,0,0,0401,48,12,120,36,BT-2026-01,2026-12-01,2027-05-30,Amul Dairy Distributors,"UHT Toned Milk Tetra Pack 1L"',
  '"Amul Butter, Salted 500g",AMUL-BTR-500,8901262010023,company_perishable,finished_goods,Dairy,Butter & Cheese,Amul,GCMMF Ltd,10012021000071,pc,500g,20 per carton,Box,Solid,Pre-packed Unit,Chilled (2-8°C),9,months,285,295,252,12,6,6,0405,24,6,60,20,BT-2026-02,2026-12-05,2027-09-05,Amul Dairy Distributors,"Pasteurised salted table butter"',
  'Tata Salt Vacuum Evaporated 1kg,TATA-SLT-1KG,8904043901015,company_non_food,trading_goods,Grocery,Salt & Sugar,Tata,Tata Consumer Products,10014031001025,pc,1kg,25 per bag,Pouch,Granules,Pre-packed Unit,Ambient / Dry,24,months,28,28,22.5,0,0,0,2501,100,20,250,50,,,,Metro Wholesale Foods,"Iodised vacuum evaporated salt"',
].join("\n");

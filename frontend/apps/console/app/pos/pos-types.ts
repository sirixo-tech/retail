import type { PaperWidthMm } from "../lib/shared-receipt-renderer";
import {
  defaultWeighingScaleConfig,
  type WeighingScaleConfig,
} from "../lib/weighing-scale";

export type SoundTone = "beep" | "click" | "chime" | "pop";

export type PosSettings = {
  quickAdd: boolean;
  tapSound: boolean;
  soundTone: SoundTone;
  soundVolume: number;
  tapCardToAdd: boolean;
  holdSales: boolean;
  points: boolean;
  enableDiscount: boolean;
  allowOversell: boolean;
  showImages: boolean;
  showStock: boolean;
  showSku: boolean;
  showCategories: boolean;
  showBrands: boolean;
  defaultPayMethod: "cash" | "upi" | "card";
  gridColumns: 3 | 4 | 5;
  pageSize: number;
  keyboardShortcuts: boolean;
  cartPosition: "right" | "left";
  themeMode: "light" | "dark";
  weighingScale?: WeighingScaleConfig;
};

export const defaultPosSettings: PosSettings = {
  quickAdd: true,
  tapSound: true,
  soundTone: "beep",
  soundVolume: 0.7,
  tapCardToAdd: true,
  holdSales: true,
  points: true,
  enableDiscount: true,
  allowOversell: false,
  showImages: true,
  showStock: true,
  showSku: true,
  showCategories: true,
  showBrands: true,
  defaultPayMethod: "cash",
  gridColumns: 4,
  pageSize: 12,
  keyboardShortcuts: true,
  cartPosition: "right",
  themeMode: "light",
  weighingScale: defaultWeighingScaleConfig,
};

export const POS_SETTINGS_KEY = "selfx-pos-settings-v2";

export type ShiftSummary = {
  id: string;
  status: string;
  opened_at: string;
  opened_by_name: string;
  opening_cash_paise: number;
  sales_this_shift_paise: number;
  paid_orders_count: number;
  unpaid_orders_count: number;
  unpaid_orders_paise: number;
  by_payment_method: { method: string; count: number; total_paise: number }[];
  breakdown: {
    discount_paise: number;
    tax_paise: number;
    service_charge_paise: number;
    delivery_count: number;
    delivery_paise: number;
    refunds_count: number;
    refunds_paise: number;
  };
  cash_drawer: {
    opening_paise: number;
    cash_sales_paise: number;
    paid_in_paise: number;
    paid_out_paise: number;
    expected_paise: number;
  };
};

export type ItemBatch = {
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

export type PosPriceList = {
  id: string;
  name: string;
  channel: string;
  priority?: number;
  is_default?: boolean;
  is_active?: boolean;
};

export type PosPriceListItem = {
  id?: string;
  store_item_id: string;
  min_qty: number;
  mrp_paise?: number | null;
  selling_price_paise: number;
};

export type PosQuoteAppliedPromo = {
  id: string;
  name: string;
  code?: string | null;
  promo_type: string;
  discount_paise: number;
  auto_applied?: boolean;
};

export type PosQuoteFreeItem = {
  store_item_id: string;
  name: string;
  qty: number;
  promotion_id: string;
  promotion_name: string;
};

export type PosQuoteData = {
  subtotal_paise: number;
  manual_discount_paise: number;
  promo_discount_paise: number;
  coupon_discount_paise: number;
  loyalty_discount_paise: number;
  total_discount_paise: number;
  shipping_paise: number;
  taxable_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  cess_paise: number;
  round_off_paise: number;
  total_paise: number;
  gst_pricing_mode?: "inclusive" | "exclusive";
  applied_promotions: PosQuoteAppliedPromo[];
  free_items: PosQuoteFreeItem[];
};

export type GiftCardLookupCard = {
  id: string;
  code: string;
  status: string;
  balance_paise: number;
  initial_amount_paise?: number;
  expires_at?: string | null;
  recipient_name?: string | null;
};

export type Item = {
  id: string;
  name: string;
  sku: string;
  paise: number;
  image?: string | null;
  category?: string | null;
  categoryId?: string | null;
  brand?: string | null;
  onHand?: number;
  reserved?: number;
  available?: number;
  trackStock?: boolean;
  isAvailable?: boolean;
  isPopular?: boolean;
  batchNumber?: string | null;
  expiresOn?: string | null;
  batches?: ItemBatch[];
  variant_group_id?: string | null;
  variant_label?: string | null;
  variant_parent_name?: string | null;
  soldBy?: "unit" | "weight";
  plu?: string;
  barcode?: string;
  minWeightKg?: number;
  maxWeightKg?: number;
  mrpPaise?: number | null;
  wholesalePaise?: number | null;
  minPricePaise?: number | null;
  costPaise?: number | null;
};

export type GroupedCatalogItem = Item & {
  variantCount?: number;
  minPaise?: number;
  maxPaise?: number;
  allVariants?: Item[];
};

export type VariantModalGroup = {
  parentName: string;
  image?: string | null;
  category?: string | null;
  variants: Item[];
};

export type LastCreditNote = {
  creditNoteNumber: string;
  originalInvoice: string;
  itemName: string;
  qty: number;
  amountPaise: number;
  reason: string;
  createdAt: string;
};

export type LastVoidSlip = {
  saleId: string;
  saleNumber: string;
  reason: string;
  voidedAt: string;
};

export type PrinterLifecycleState = {
  autoPrintReturn: boolean;
  autoPrintShiftZ: boolean;
  autoPrintVoid: boolean;
  paperWidth: "80mm" | "58mm";
  posPaperMm: PaperWidthMm;
  packingSlipPaperMm: PaperWidthMm;
  onlinePaperMm: PaperWidthMm;
};

export type KioskQrReceipt = {
  order_id?: string;
  order_number: string;
  token_number?: string | number | null;
  display_token?: string | null;
  store_name?: string;
  store_address?: string;
  store_phone?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  date?: string;
  validated_at?: string;
  validated_by?: string;
  lines: Array<{ name: string; qty: number; price: number; total: number; checked?: boolean }>;
  subtotal_paise: number;
  discount_paise?: number;
  total_paise: number;
  payment_method?: string;
  payment_status?: string;
  auto_print?: boolean;
  open_drawer?: boolean;
  print_serving_checklist?: boolean;
  stamp_text?: string;
  qr_code?: string;
};

export type KioskQrResult = {
  status: "verified" | "already_redeemed" | "payment_required" | "error";
  qrCode: string;
  message: string;
  validatedAt?: string;
  validatedBy?: string;
  agentOnline?: boolean;
  receipt?: KioskQrReceipt;
};

export type ReturnSale = {
  id: string;
  lines: {
    id: string;
    name: string;
    qty: string;
    unit_price_paise?: number;
    line_total_paise?: number;
  }[];
};

export type HeldDraftMeta = {
  customer_id?: string | null;
  customer_name?: string | null;
  coupon_code?: string | null;
  discount?: string;
  discount_mode?: "rupees" | "percent";
  notes?: string;
};

export type HeldDraft = {
  id: string;
  label: string | null;
  lines: { store_item_id: string; qty: number }[];
  meta?: HeldDraftMeta | null;
};

export type PrintStatusBanner = {
  type: "queued" | "success" | "error";
  message: string;
};

export type ParkedSale = {
  client_uuid: string;
  provisional_number?: string;
  rung_up_at?: string;
  cash_tender_paise: number;
  total_paise?: number;
  customer_id?: string | null;
  customer_name?: string | null;
  discount_paise?: number;
  discount_reason?: string;
  shipping_paise?: number;
  coupon_code?: string | null;
  terminal_id?: string | null;
  oversell?: boolean;
  payments?: Array<{ method: string; amount_paise: number }>;
  lines: Array<{
    store_item_id: string;
    name?: string;
    qty: number;
    unit_price_paise?: number;
    price_reason?: string;
  }>;
};

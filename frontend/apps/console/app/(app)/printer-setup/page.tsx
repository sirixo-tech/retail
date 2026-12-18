"use client";

import { Button, useToast } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Copy,
  Edit3,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  Minus,
  Monitor,
  Network,
  Package,
  Play,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Save,
  Scissors,
  Settings2,
  Store as StoreIcon,
  Tablet,
  Terminal,
  Ticket,
  Upload,
  Usb,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { AGENT_URL, checkAgentStatus, DEVICE_TOKEN_KEY } from "../../lib/print-transport";
import { sanitizeReceiptHtml } from "../../lib/sanitize-html";
import {
  normalizePaperWidthMm,
  paperWidthToPreviewPx,
  renderReceiptHtml,
  SAMPLE_RECEIPT_ORDER,
  type PaperWidthMm,
  type ReceiptPreviewOrder,
  type TemplateStyleId,
} from "../../lib/shared-receipt-renderer";

type PaperFormat = "56mm" | "58mm" | "80mm" | "112mm" | "A4" | "label_50x25";
type DefaultRollWidthMm = 56 | 80 | 112;
type ChannelPaperWidth = "default" | "56mm" | "80mm" | "112mm" | "a4";
type ChannelTemplateStyle = "default" | TemplateStyleId;
type ThermalLogoMode = "esc_star_24" | "gs_v_0_compact" | "nv_logo" | "off";

type PackingSlipChannelConfig = {
  paper_width: "default" | "56mm" | "80mm" | "112mm";
  template_style: ChannelTemplateStyle;
};

type HardwarePrinterSummary = {
  id: string;
  name: string;
  role: string;
  transport: string;
  driver: string;
  paperWidth: string;
  status: "online" | "standby" | "offline";
  ipAddress?: string;
};

type ReceiptBlock = {
  id: string;
  title: string;
  subtitle: string;
  enabled: boolean;
  fontSize: "S" | "M" | "L";
  align: "left" | "center" | "right";
  bold: boolean;
  tags: string[];
};

type ChannelPrintConfig = {
  enabled: boolean;
  customer_receipt: boolean;
  counter_receipt: boolean;
  auto_counter_on_order: boolean;
  validation_receipt_on_scan: boolean;
  auto_print: boolean;
  customer_printer_id: string;
  counter_printer_id: string;
  copies: number;
  counter_copies: number;
  open_drawer: boolean;
  cut_paper: boolean;
  cut_between?: boolean;
  cut_style?: "partial" | "partial_then_full" | "full";
  store_copy?: boolean;
  print_validation_qr: boolean;
  qr_size: "S" | "M" | "L";
  print_queue_token: boolean;
  print_itemized_lines: boolean;
  single_use_qr: boolean;
  verify_paid_on_scan: boolean;
  print_serving_checklist: boolean;
  qr_instruction: string;
  counter_stamp: string;
  paper_width?: ChannelPaperWidth;
  template_style?: ChannelTemplateStyle;
  auto_print_return?: boolean;
  auto_print_shift_z?: boolean;
  auto_print_void?: boolean;
};

type ChannelsConfig = {
  pos: ChannelPrintConfig;
  kiosk: ChannelPrintConfig;
  online: ChannelPrintConfig;
  packing_slip: PackingSlipChannelConfig;
};

type KioskPrintingConfig = {
  auto_print_kiosk_slip: boolean;
  print_validation_qr: boolean;
  qr_size: "S" | "M" | "L";
  print_queue_token_banner: boolean;
  print_itemized_lines: boolean;
  kiosk_slip_copies: number;
  kiosk_slip_instruction: string;
  auto_print_counter_handover_receipt: boolean;
  counter_receipt_copies: number;
  print_serving_checklist: boolean;
  single_use_qr_redemption: boolean;
  require_paid_status_on_scan: boolean;
  open_drawer_on_unpaid_scan: boolean;
  counter_stamp_text: string;
};

type PrinterSetupState = {
  activeTemplateTab: PaperFormat;
  default_paper_width_mm: DefaultRollWidthMm;
  default_template_style: TemplateStyleId;
  feedLines: number;
  codepage: string;
  thermal_logo_mode: ThermalLogoMode;
  channels: ChannelsConfig;
  headerStoreName: string;
  headerTagline: string;
  headerAddress: string;
  headerPhone: string;
  headerGstin: string;
  headerFssai: string;
  headerDrugLic: string;
  invoiceTitle: string;
  upiVpa: string;
  storeLogoUrl: string;
  returnPolicyText: string;
  footerThankYou: string;
  auto_print_return: boolean;
  auto_print_shift_z: boolean;
  auto_print_void: boolean;
  blocks: ReceiptBlock[];
  store_blocks: ReceiptBlock[];
  kiosk_printing: KioskPrintingConfig;
};

function printerStorageKey(storeId: string): string {
  return `selfx-printer-setup-v3:${storeId}`;
}

function normalizeDefaultRollWidthMm(raw?: number | string | null): DefaultRollWidthMm {
  const mm = normalizePaperWidthMm(raw);
  if (mm <= 58) return 56;
  if (mm >= 100 && mm < 200) return 112;
  return 80;
}

function normalizeChannelPaperWidth(raw?: unknown, allowA4 = false): ChannelPaperWidth {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!s || s === "default" || s === "inherit") return "default";
  if (allowA4 && (s === "a4" || s.includes("210"))) return "a4";
  if (s.includes("112")) return "112mm";
  if (s.includes("56") || s.includes("58")) return "56mm";
  if (s.includes("80")) return "80mm";
  return "default";
}

function normalizeTemplateStyle(raw?: unknown, fallback: TemplateStyleId = "standard_gst"): TemplateStyleId {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "compact" || s === "detailed_b2b" || s === "lean_packing_slip" || s === "standard_gst") {
    return s;
  }
  return fallback;
}

function normalizeChannelTemplateStyle(raw?: unknown): ChannelTemplateStyle {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!s || s === "default" || s === "inherit") return "default";
  return normalizeTemplateStyle(s);
}

function normalizeThermalLogoMode(raw?: unknown): ThermalLogoMode {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "esc_star_24" || s === "gs_v_0_compact" || s === "nv_logo" || s === "off") {
    return s;
  }
  return "esc_star_24";
}

function sanitizeSafeLogoUrl(raw?: string | null): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(value)) {
    return value;
  }
  return "";
}

const TEMPLATE_STYLE_LABELS: Record<TemplateStyleId, string> = {
  standard_gst: "Standard GST",
  compact: "Compact",
  detailed_b2b: "Detailed B2B",
  lean_packing_slip: "Lean Packing Slip",
};

const STORE_COPY_LEAN_ENABLED_IDS = new Set([
  "store_identity",
  "invoice_banner",
  "invoice_meta",
  "register_cashier",
  "customer_info",
  "line_items",
  "item_hsn_sku",
  "items_qty_summary",
  "grand_total",
  "validation_qr",
]);

function cleanPrinterId(id?: string | null): string {
  return id && !id.startsWith("prn-") ? id : "";
}

type PreviewItem = {
  id: string;
  name: string;
  sku: string;
  hsn?: string;
  qty: number;
  unit_price_paise: number;
  selling_price_paise: number;
  mrp_paise: number;
  gst_bps: number;
};

function formatInrPaise(paise: number): string {
  return `₹${((paise || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function channelConfig(
  customerPrinter: string,
  counterPrinter: string,
  patch: Partial<ChannelPrintConfig>,
): ChannelPrintConfig {
  return {
    enabled: true,
    customer_receipt: true,
    counter_receipt: false,
    auto_counter_on_order: false,
    validation_receipt_on_scan: false,
    auto_print: true,
    customer_printer_id: customerPrinter,
    counter_printer_id: counterPrinter,
    copies: 1,
    counter_copies: 1,
    open_drawer: false,
    cut_paper: true,
    cut_between: true,
    cut_style: "partial_then_full",
    store_copy: Boolean(patch.store_copy ?? patch.counter_receipt ?? patch.auto_counter_on_order),
    print_validation_qr: false,
    qr_size: "L",
    print_queue_token: false,
    print_itemized_lines: true,
    single_use_qr: true,
    verify_paid_on_scan: true,
    print_serving_checklist: true,
    qr_instruction: "Show this QR at the counter, or to the delivery person, for validation.",
    counter_stamp: "QR VERIFIED — READY TO HAND OVER",
    paper_width: "default",
    template_style: "default",
    ...patch,
  };
}

const defaultPrinterState: PrinterSetupState = {
  activeTemplateTab: "80mm",
  default_paper_width_mm: 80,
  default_template_style: "standard_gst",
  feedLines: 3,
  codepage: "PC437",
  thermal_logo_mode: "esc_star_24",
  headerStoreName: "",
  headerTagline: "",
  headerAddress: "",
  headerPhone: "",
  headerGstin: "",
  headerFssai: "",
  headerDrugLic: "",
  invoiceTitle: "TAX INVOICE",
  upiVpa: "",
  storeLogoUrl: "",
  returnPolicyText: "Goods once sold can be exchanged within 7 days with original bill.",
  footerThankYou: "Thank you for shopping with us! Visit again.",
  auto_print_return: true,
  auto_print_shift_z: true,
  auto_print_void: false,
  blocks: [
    {
      id: "store_logo",
      title: "Store Logo & Monogram",
      subtitle: "High-contrast monochrome bitmap logo at the top of the receipt",
      enabled: true,
      fontSize: "L",
      align: "center",
      bold: true,
      tags: ["Logo", "Header"],
    },
    {
      id: "store_identity",
      title: "Store Name & Tagline",
      subtitle: "Legal trade name and store subtitle banner",
      enabled: true,
      fontSize: "L",
      align: "center",
      bold: true,
      tags: ["Trade Name", "Tagline"],
    },
    {
      id: "store_contact",
      title: "Store Address & Contact Info",
      subtitle: "Branch street address, city, PIN code, and support phone number",
      enabled: true,
      fontSize: "S",
      align: "center",
      bold: false,
      tags: ["Address", "Phone", "Email"],
    },
    {
      id: "tax_licences",
      title: "GSTIN, FSSAI & Statutory Licenses",
      subtitle: "Mandatory tax registration numbers printed below address",
      enabled: true,
      fontSize: "S",
      align: "center",
      bold: true,
      tags: ["GSTIN", "FSSAI", "CIN"],
    },
    {
      id: "invoice_banner",
      title: "Invoice Title Header",
      subtitle: "Displays TAX INVOICE, CASH MEMO, or ESTIMATE title bar",
      enabled: true,
      fontSize: "M",
      align: "center",
      bold: true,
      tags: ["TAX INVOICE"],
    },
    {
      id: "invoice_meta",
      title: "Bill Number, Date & Time",
      subtitle: "Sequential invoice reference, date, and exact timestamp",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["Bill No", "Date", "Time"],
    },
    {
      id: "register_cashier",
      title: "POS Register & Cashier Name",
      subtitle: "Counter terminal code, shift ID, and billed staff member",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["Counter", "Cashier", "Channel"],
    },
    {
      id: "customer_info",
      title: "Customer Details & GSTIN",
      subtitle: "Customer name, phone number, B2B GSTIN, and delivery address",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["Customer Name", "Mobile", "Buyer GSTIN"],
    },
    {
      id: "line_items",
      title: "Itemized Products Table",
      subtitle: "Product name, qty, unit rate, and line total columns",
      enabled: true,
      fontSize: "M",
      align: "left",
      bold: false,
      tags: ["Item Name", "Qty", "Rate", "Total"],
    },
    {
      id: "item_hsn_sku",
      title: "HSN Code, SKU & Tax % per Line",
      subtitle: "Print secondary sub-line under each item with HSN and SKU",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["HSN", "SKU", "GST %"],
    },
    {
      id: "item_mrp_savings",
      title: "MRP vs Selling Price Column",
      subtitle: "Show original MRP alongside discounted selling price",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["MRP", "Item Discount"],
    },
    {
      id: "subtotal_discounts",
      title: "Subtotal, Promo Discount & Shipping",
      subtitle: "Gross subtotal, coupon/manual discount, and delivery fee",
      enabled: true,
      fontSize: "S",
      align: "right",
      bold: false,
      tags: ["Subtotal", "Discount", "Shipping"],
    },
    {
      id: "gst_breakup",
      title: "GST Tax Breakup Table (CGST / SGST / IGST)",
      subtitle: "Detailed taxable value, CGST, SGST, and total tax summary",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["Taxable", "CGST", "SGST"],
    },
    {
      id: "grand_total",
      title: "Grand Total & Round-Off Banner",
      subtitle: "High-visibility net payable total with coin round-off",
      enabled: true,
      fontSize: "L",
      align: "right",
      bold: true,
      tags: ["Grand Total", "Round Off"],
    },
    {
      id: "items_qty_summary",
      title: "Total Items & Total Quantity Count",
      subtitle: "Quick bag-check counter (e.g. Items: 4 | Total Qty: 7)",
      enabled: true,
      fontSize: "S",
      align: "center",
      bold: true,
      tags: ["Items Count", "Total Qty"],
    },
    {
      id: "savings_highlight",
      title: "Customer Total Savings Box",
      subtitle: "Highlighted banner showing 'YOU SAVED ₹... ON THIS BILL!'",
      enabled: true,
      fontSize: "M",
      align: "center",
      bold: true,
      tags: ["You Saved Banner"],
    },
    {
      id: "payment_tender",
      title: "Payment Mode, Tendered Cash & Change",
      subtitle: "Breakdown of Cash, Card, UPI, or Khata tender and change returned",
      enabled: true,
      fontSize: "S",
      align: "left",
      bold: false,
      tags: ["Payment Mode", "Cash Tendered", "Change"],
    },
    {
      id: "loyalty_khata",
      title: "Loyalty Points & Khata Balance Summary",
      subtitle: "Points earned on this bill, available points, and credit due",
      enabled: true,
      fontSize: "S",
      align: "center",
      bold: false,
      tags: ["Points Earned", "Total Points", "Khata Balance"],
    },
    {
      id: "upi_qr_code",
      title: "Dynamic UPI Payment QR Code",
      subtitle: "Prints scannable BHIM / PhonePe / GPay QR code with exact bill amount",
      enabled: true,
      fontSize: "M",
      align: "center",
      bold: true,
      tags: ["UPI QR", "VPA ID"],
    },
    {
      id: "invoice_barcode",
      title: "Scannable Invoice Barcode (CODE-128)",
      subtitle: "1D barcode at bottom of receipt for instant bill lookup & returns",
      enabled: true,
      fontSize: "M",
      align: "center",
      bold: false,
      tags: ["CODE128", "Quick Return"],
    },
    {
      id: "footer_policy",
      title: "Return Policy & Thank You Footer",
      subtitle: "Exchange terms, store hours, and custom thank-you message",
      enabled: true,
      fontSize: "S",
      align: "center",
      bold: false,
      tags: ["Terms", "Thank You"],
    },
  ],
  store_blocks: [],
  channels: {
    pos: channelConfig("", "", {
      counter_receipt: true,
      auto_counter_on_order: true,
      store_copy: true,
      open_drawer: true,
      auto_print_return: true,
      auto_print_shift_z: true,
      auto_print_void: false,
      qr_instruction: "POS customer bill. The attached counter copy can be turned off.",
      counter_stamp: "COUNTER COPY — PACK & FILE",
    }),
    kiosk: channelConfig("", "", {
      auto_print: true,
      customer_receipt: true,
      counter_receipt: false,
      auto_counter_on_order: false,
      validation_receipt_on_scan: true,
      store_copy: false,
      print_validation_qr: true,
      print_queue_token: true,
      qr_instruction: "Prepaid kiosk order. Scan this QR at the counter to print the store receipt and collect the items.",
      counter_stamp: "QR VERIFIED AT COUNTER — READY TO SERVE",
    }),
    online: channelConfig("", "", {
      auto_counter_on_order: true,
      counter_receipt: true,
      store_copy: true,
      validation_receipt_on_scan: true,
      print_validation_qr: true,
      print_queue_token: true,
      open_drawer: false,
      qr_instruction: "Show this QR at the store for pickup, or to the delivery person at handover.",
      counter_stamp: "ONLINE ORDER VERIFIED — HAND OVER",
    }),
    packing_slip: {
      paper_width: "default",
      template_style: "lean_packing_slip",
    },
  },
  kiosk_printing: {
    auto_print_kiosk_slip: true,
    print_validation_qr: true,
    qr_size: "L",
    print_queue_token_banner: true,
    print_itemized_lines: true,
    kiosk_slip_copies: 1,
    kiosk_slip_instruction: "Scan this QR slip at the counter to validate & collect your items.",
    auto_print_counter_handover_receipt: true,
    counter_receipt_copies: 1,
    print_serving_checklist: true,
    single_use_qr_redemption: true,
    require_paid_status_on_scan: true,
    open_drawer_on_unpaid_scan: true,
    counter_stamp_text: "QR VERIFIED AT COUNTER — READY TO SERVE",
  },
};

function kioskChannelFromPrinting(
  printing: Partial<KioskPrintingConfig> | undefined,
  base: ChannelPrintConfig,
): ChannelPrintConfig {
  if (!printing) return base;
  return {
    ...base,
    auto_print: printing.auto_print_kiosk_slip ?? base.auto_print,
    customer_receipt: printing.auto_print_kiosk_slip ?? base.customer_receipt,
    print_validation_qr: printing.print_validation_qr ?? base.print_validation_qr,
    qr_size: printing.qr_size ?? base.qr_size,
    print_queue_token: printing.print_queue_token_banner ?? base.print_queue_token,
    print_itemized_lines: printing.print_itemized_lines ?? base.print_itemized_lines,
    copies: printing.kiosk_slip_copies ?? base.copies,
    qr_instruction: printing.kiosk_slip_instruction ?? base.qr_instruction,
    validation_receipt_on_scan: printing.auto_print_counter_handover_receipt ?? base.validation_receipt_on_scan,
    counter_copies: printing.counter_receipt_copies ?? base.counter_copies,
    print_serving_checklist: printing.print_serving_checklist ?? base.print_serving_checklist,
    single_use_qr: printing.single_use_qr_redemption ?? base.single_use_qr,
    verify_paid_on_scan: printing.require_paid_status_on_scan ?? base.verify_paid_on_scan,
    open_drawer: printing.open_drawer_on_unpaid_scan ?? base.open_drawer,
    counter_stamp: printing.counter_stamp_text ?? base.counter_stamp,
    auto_counter_on_order: base.auto_counter_on_order,
    store_copy: base.store_copy ?? false,
  };
}

function token() {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

type ServerBlock = {
  id?: string;
  type: "text" | "spacer" | "feed" | "rule" | "columns" | "barcode" | "qr" | "cut";
  content?: string;
  align?: "left" | "center" | "right";
  weight?: "regular" | "bold";
  size?: "sm" | "md" | "lg";
  uppercase?: boolean;
  lines?: number;
  data?: string;
  columns?: Array<{ content: string; align?: "left" | "center" | "right"; weight?: "regular" | "bold" }>;
};

export default function PrinterSetupPage() {
  const [state, setState] = useState<PrinterSetupState>(defaultPrinterState);
  const [hardwarePrinters, setHardwarePrinters] = useState<HardwarePrinterSummary[]>([]);
  const [storeProfileLogoUrl, setStoreProfileLogoUrl] = useState<string>("");
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [queryStoreId, setQueryStoreId] = useState<string | null>(null);
  const [activeLocationName, setActiveLocationName] = useState<string>("");
  const [activeLocationRole, setActiveLocationRole] = useState<"store" | "warehouse">("store");
  const [tenantBrandName, setTenantBrandName] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();
  const [showPairModal, setShowPairModal] = useState(false);
  const [pairCodeInput, setPairCodeInput] = useState("");
  const [pairingStatus, setPairingStatus] = useState<string | null>(null);
  const [localAuthFallbackCmd, setLocalAuthFallbackCmd] = useState<string | null>(null);
  const [copiedFallbackCmd, setCopiedFallbackCmd] = useState(false);
  const [isAgentOnline, setIsAgentOnline] = useState(false);
  const [deviceToken, setDeviceToken] = useState("");
  const [webUsbSupported, setWebUsbSupported] = useState(false);
  const [webUsbDeviceCount, setWebUsbDeviceCount] = useState(0);
  const [previewChannel, setPreviewChannel] = useState<"pos" | "kiosk" | "online">("pos");
  const [previewCopy, setPreviewCopy] = useState<"customer" | "counter">("customer");
  const [storePreviewItems, setStorePreviewItems] = useState<PreviewItem[]>([]);
  const [previewOrders, setPreviewOrders] = useState<ReceiptPreviewOrder[]>([]);
  const [selectedPreviewOrderId, setSelectedPreviewOrderId] = useState<string>("sample");
  const [studioTab, setStudioTab] = useState<"content" | "layout">("content");
  const [expandedBlockId, setExpandedBlockId] = useState<string | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(100);
  const [showDuplicateBanner, setShowDuplicateBanner] = useState<boolean>(false);
  const [previewStaffName, setPreviewStaffName] = useState("");
  const [previewTerminalName, setPreviewTerminalName] = useState("");
  const [previewDateLabel, setPreviewDateLabel] = useState("");
  const [previewMode, setPreviewMode] = useState<"visual" | "shared" | "server">("visual");
  const [serverHtml, setServerHtml] = useState<string>("");
  const [serverWarnings, setServerWarnings] = useState<string[]>([]);
  const [loadingServerPreview, setLoadingServerPreview] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshAgentStatus = useCallback(async () => {
    const online = await checkAgentStatus();
    setIsAgentOnline(online);
    if (typeof window !== "undefined") {
      setDeviceToken(window.localStorage.getItem(DEVICE_TOKEN_KEY) || "");
    }
    if (typeof navigator !== "undefined" && "usb" in navigator) {
      setWebUsbSupported(true);
      try {
        const devices = await (navigator as any).usb.getDevices();
        setWebUsbDeviceCount(Array.isArray(devices) ? devices.length : 0);
      } catch {
        setWebUsbDeviceCount(0);
      }
    } else {
      setWebUsbSupported(false);
      setWebUsbDeviceCount(0);
    }
  }, []);

  async function fetchCodeFromAgent() {
    if (!storeId) {
      setPairingStatus("Open a store first, then pair the agent.");
      return;
    }
    setPairingStatus("Checking the print agent on this computer...");
    let fingerprint = "agent-local";
    try {
      const status = await fetch("http://127.0.0.1:27182/status");
      if (!status.ok) throw new Error("offline");
      const statusBody = (await status.json()) as { fingerprint?: string };
      if (statusBody.fingerprint) fingerprint = statusBody.fingerprint;
    } catch {
      setPairingStatus("Print Agent is not running on this computer. Start it, then fetch the code again.");
      return;
    }
    try {
      const res = await fetch("/api/v1/printers/pair-code", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({ store_id: storeId, agent_fingerprint: fingerprint }),
      });
      const body = await res.json();
      if (res.ok && body.data?.code) {
        setPairCodeInput(String(body.data.code));
        setPairingStatus("Code ready. Authorize it to link this computer.");
      } else {
        setPairingStatus(body.error?.message || "Could not create a pairing code.");
      }
    } catch {
      setPairingStatus("Could not reach the store to create a pairing code.");
    }
  }

  async function submitPairCode() {
    if (!storeId || pairCodeInput.trim().length !== 4) return;
    setPairingStatus("Authorizing pairing code...");
    setLocalAuthFallbackCmd(null);
    try {
      const res = await fetch("/api/v1/printers/pair", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          code: pairCodeInput.trim(),
          store_id: storeId,
        }),
      });

      const body = await res.json();
      if (res.ok && body.data?.device_token) {
        const nextToken = String(body.data.device_token);
        window.localStorage.setItem(DEVICE_TOKEN_KEY, nextToken);
        setDeviceToken(nextToken);

        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          const authRes = await fetch(`${AGENT_URL}/authorize`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              device_token: nextToken,
              cloud_api_url: window.location.origin,
              agent_scope: "store",
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!authRes.ok) {
            throw new Error(`Local Print Agent responded with HTTP ${authRes.status}`);
          }
          setPairingStatus("Paired & verified. This computer can print silently.");
          showToast("Print Agent paired with this store.", "ok");
          void refreshAgentStatus();
          setTimeout(() => setShowPairModal(false), 900);
        } catch {
          const cliCmd = `selfx-print-agent configure --cloud ${window.location.origin} --token ${nextToken}`;
          setLocalAuthFallbackCmd(cliCmd);
          setPairingStatus(
            "Cloud token issued, but the browser could not reach http://127.0.0.1:27182/authorize (Safari, HTTPS block, or remote PC). Run the CLI command below on the print PC to complete pairing.",
          );
          showToast("Token issued — run the CLI command on the print PC to finish pairing.", "warning");
        }
      } else {
        setPairingStatus(body.error?.message || "That code is invalid or expired. Fetch a new one.");
      }
    } catch (err: unknown) {
      setPairingStatus(err instanceof Error ? err.message : "Failed to submit pairing code.");
    }
  }

  function unpairAgent() {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(DEVICE_TOKEN_KEY);
      setDeviceToken("");
      setPairingStatus("Agent unpaired from this browser.");
      showToast("Print Agent unpaired from this browser.", "ok");
    }
  }

  async function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !storeId) return;
    setUploadingLogo(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/v1/stores/${storeId}/online-store/media`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: fd,
      });
      const body = (await res.json().catch(() => null)) as { data?: { url?: string }; error?: { message?: string } } | null;
      if (!res.ok || !body?.data?.url) {
        showToast(body?.error?.message || "Failed to upload receipt logo.", "error");
        return;
      }
      const uploadedLogoUrl = sanitizeSafeLogoUrl(body.data!.url!);
      if (!uploadedLogoUrl) {
        showToast("Logo URL scheme is not allowed.", "error");
        return;
      }
      setState((prev) => ({ ...prev, storeLogoUrl: uploadedLogoUrl }));
      showToast("Receipt logo uploaded. Click Save Settings to persist.", "ok");
    } catch {
      showToast("Could not upload logo file.", "error");
    } finally {
      setUploadingLogo(false);
    }
  }

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    fetch(`/api/v1/stores/${storeId}/printer-preview-orders?channel=${previewChannel}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!active) return;
        const list = Array.isArray(body?.data) ? (body.data as ReceiptPreviewOrder[]) : [];
        setPreviewOrders(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storeId, previewChannel]);

  const editingStoreCopy = previewCopy === "counter";
  const validationBlock: ReceiptBlock = useMemo(
    () => ({
      id: "validation_qr",
      title: "Validation QR",
      subtitle: "Order number, token, and QR the counter scans to confirm pickup or handover",
      enabled: true,
      fontSize: "M",
      align: "center",
      bold: true,
      tags: ["QR", "Token", "Order"],
    }),
    [],
  );

  const buildDefaultStoreBlocks = useCallback(
    (customerBlocks: ReceiptBlock[]): ReceiptBlock[] => [
      ...customerBlocks
        .filter((block) => block.id !== "upi_qr_code")
        .map((block) => ({
          ...block,
          enabled: STORE_COPY_LEAN_ENABLED_IDS.has(block.id),
        })),
      validationBlock,
    ],
    [validationBlock],
  );

  const layoutBlocks = useMemo(
    () =>
      editingStoreCopy
        ? state.store_blocks.length > 0
          ? state.store_blocks
          : buildDefaultStoreBlocks(state.blocks)
        : state.blocks,
    [editingStoreCopy, state.blocks, state.store_blocks, buildDefaultStoreBlocks],
  );

  const activeChannel = state.channels[previewChannel];
  const channelLabel = previewChannel === "pos" ? "POS" : previewChannel === "kiosk" ? "Kiosk" : "Online store";

  const displayBrandName = useMemo(
    () => state.headerStoreName.trim() || tenantBrandName.trim() || "Retail Store",
    [state.headerStoreName, tenantBrandName],
  );

  const effectivePreviewWidthMm: PaperWidthMm = useMemo(() => {
    const channelOverride = editingStoreCopy
      ? state.channels.packing_slip?.paper_width
      : state.channels[previewChannel]?.paper_width;
    if (!channelOverride || channelOverride === "default") {
      return state.default_paper_width_mm;
    }
    return normalizePaperWidthMm(channelOverride);
  }, [editingStoreCopy, previewChannel, state.channels, state.default_paper_width_mm]);

  const effectivePreviewWidthPx = useMemo(
    () => paperWidthToPreviewPx(effectivePreviewWidthMm),
    [effectivePreviewWidthMm],
  );

  const effectiveTemplateStyle: TemplateStyleId = useMemo(() => {
    const override = editingStoreCopy
      ? state.channels.packing_slip?.template_style
      : state.channels[previewChannel]?.template_style;
    if (!override || override === "default") {
      return state.default_template_style;
    }
    return override;
  }, [editingStoreCopy, previewChannel, state.channels, state.default_template_style]);

  const effectiveWidthLabel =
    effectivePreviewWidthMm >= 200 ? "A4 PDF" : `${effectivePreviewWidthMm}mm`;

  const printersHref = queryStoreId
    ? `/printers?store_id=${encodeURIComponent(queryStoreId)}`
    : "/printers";

  const selectedLiveOrder = useMemo(
    () =>
      selectedPreviewOrderId !== "sample"
        ? (previewOrders.find((o) => o.id === selectedPreviewOrderId) ?? null)
        : null,
    [selectedPreviewOrderId, previewOrders],
  );

  const buildServerTemplateBlocks = useCallback((): ServerBlock[] => {
    const mapSize = (sz: ReceiptBlock["fontSize"]): "sm" | "md" | "lg" =>
      sz === "L" ? "lg" : sz === "M" ? "md" : "sm";
    const mapWeight = (bold: boolean): "bold" | "regular" => (bold ? "bold" : "regular");

    const out: ServerBlock[] = [];
    const enabledBlocks = layoutBlocks.filter((b) => b.enabled);
    const hasHsnSku = layoutBlocks.some((b) => b.id === "item_hsn_sku" && b.enabled);
    let hasGstinId = false;
    let hasInvoiceId = false;
    let hasTaxTableId = false;

    for (const block of enabledBlocks) {
      const align = block.align;
      const weight = mapWeight(block.bold);
      const size = mapSize(block.fontSize);

      switch (block.id) {
        case "store_logo":
          out.push({
            type: "text",
            content: state.storeLogoUrl
              ? `[LOGO: ${displayBrandName}]`
              : displayBrandName.slice(0, 2).toUpperCase(),
            align,
            weight: "bold",
            size: "md",
          });
          break;
        case "store_identity":
          out.push({
            type: "text",
            content: displayBrandName,
            align,
            weight,
            size,
            uppercase: true,
          });
          if (state.headerTagline && !editingStoreCopy) {
            out.push({ type: "text", content: state.headerTagline, align, weight: "regular", size: "sm" });
          }
          break;
        case "store_contact": {
          const contactParts = [
            state.headerAddress || "{{store_address}}",
            state.headerPhone ? `Ph: ${state.headerPhone}` : "Ph: {{store_phone}}",
          ].filter(Boolean);
          out.push({ type: "text", content: contactParts.join("\n"), align, weight, size });
          break;
        }
        case "tax_licences": {
          hasGstinId = true;
          const parts = [
            `GSTIN: ${state.headerGstin || "{{gstin}}"}`,
            state.headerFssai ? `FSSAI: ${state.headerFssai}` : "",
            state.headerDrugLic ? `DL: ${state.headerDrugLic}` : "",
          ].filter(Boolean);
          out.push({ id: "gstin", type: "text", content: parts.join(" | "), align, weight, size });
          break;
        }
        case "invoice_banner":
          out.push({ type: "rule" });
          out.push({
            type: "text",
            content: editingStoreCopy ? `${channelLabel.toUpperCase()} STORE COPY` : state.invoiceTitle || "TAX INVOICE",
            align,
            weight: "bold",
            size,
            uppercase: true,
          });
          if (editingStoreCopy && activeChannel.counter_stamp) {
            out.push({
              type: "text",
              content: activeChannel.counter_stamp,
              align: "center",
              weight: "bold",
              size: "sm",
              uppercase: true,
            });
          }
          out.push({ type: "rule" });
          break;
        case "invoice_meta":
          hasInvoiceId = true;
          out.push({
            id: "invoice_number",
            type: "text",
            content: activeChannel.print_queue_token
              ? "Bill No: {{sale_number}} | Token: #{{token_number}}\nDate: {{created_at}}"
              : "Bill No: {{sale_number}}\nDate: {{created_at}}",
            align,
            weight,
            size,
          });
          break;
        case "register_cashier":
          out.push({
            type: "text",
            content: `Register: ${previewTerminalName || "{{register_name}}"} | Cashier: ${previewStaffName || "{{cashier_name}}"}`,
            align,
            weight,
            size,
          });
          break;
        case "customer_info":
          out.push({
            type: "text",
            content: "Customer: {{customer_name}} ({{customer_phone}})",
            align,
            weight,
            size,
          });
          break;
        case "line_items":
          out.push({ type: "rule" });
          out.push({
            type: "columns",
            columns: [
              { content: "Item & Qty", align: "left", weight: "bold" },
              { content: "Amount", align: "right", weight: "bold" },
            ],
          });
          out.push({ type: "rule" });
          out.push({
            type: "text",
            content: hasHsnSku
              ? "{{#line_items}}{{qty}}x {{name}} @ {{unit_price}} = {{line_total}}\n  HSN: {{hsn}} | SKU: {{sku}} | GST {{gst_pct}}%\n{{/line_items}}"
              : "{{#line_items}}{{qty}}x {{name}} @ {{unit_price}} = {{line_total}}\n{{/line_items}}",
            align: "left",
            weight,
            size,
          });
          out.push({ type: "rule" });
          break;
        case "item_hsn_sku":
        case "item_mrp_savings":
          // Inline item sub-details handled within line_items
          break;
        case "subtotal_discounts":
          out.push({
            type: "columns",
            columns: [
              { content: "Subtotal", align: "left" },
              { content: "{{subtotal}}", align: "right" },
            ],
          });
          out.push({
            type: "columns",
            columns: [
              { content: "Discount", align: "left" },
              { content: "{{discount}}", align: "right" },
            ],
          });
          break;
        case "gst_breakup":
          hasTaxTableId = true;
          out.push({
            id: "tax_table",
            type: "columns",
            columns: [
              { content: "CGST + SGST", align: "left" },
              { content: "{{cgst}} + {{sgst}}", align: "right" },
            ],
          });
          break;
        case "grand_total":
          out.push({ type: "rule" });
          out.push({
            type: "columns",
            columns: [
              { content: "NET PAYABLE", align: "left", weight: "bold" },
              { content: "{{grand_total}}", align: "right", weight: "bold" },
            ],
          });
          out.push({ type: "rule" });
          break;
        case "items_qty_summary":
          out.push({
            type: "text",
            content: "Items: {{items_count}} | Total Qty: {{total_qty}}",
            align,
            weight,
            size,
          });
          break;
        case "savings_highlight":
          out.push({
            type: "text",
            content: "YOU SAVED {{savings_total}} ON THIS BILL!",
            align,
            weight: "bold",
            size,
          });
          break;
        case "payment_tender":
          out.push({
            type: "text",
            content: "Paid via {{payment_method}}",
            align,
            weight,
            size,
          });
          break;
        case "loyalty_khata":
          out.push({
            type: "text",
            content: "Loyalty Earned: {{loyalty_points_earned}} pts | Balance: {{loyalty_points_balance}} pts",
            align,
            weight,
            size,
          });
          break;
        case "upi_qr_code":
          out.push({
            type: "qr",
            data: state.upiVpa ? `upi://pay?pa=${state.upiVpa}` : "{{sale_number}}",
          });
          break;
        case "validation_qr":
          out.push({ type: "qr", data: "KSK-{{sale_number}}" });
          break;
        case "invoice_barcode":
          out.push({ type: "barcode", data: "{{sale_number}}" });
          break;
        case "footer_policy":
          if (state.returnPolicyText) {
            out.push({ type: "text", content: state.returnPolicyText, align, weight: "regular", size: "sm" });
          }
          out.push({
            type: "text",
            content: state.footerThankYou || "{{thank_you}}",
            align,
            weight: "bold",
            size,
          });
          break;
      }
    }

    if (!editingStoreCopy && !hasGstinId) {
      out.unshift({ id: "gstin", type: "text", content: `GSTIN: ${state.headerGstin || "{{gstin}}"}`, align: "center", size: "sm" });
    }
    if (!hasInvoiceId) {
      out.push({ id: "invoice_number", type: "text", content: "Bill No: {{sale_number}}", align: "center", size: "sm" });
    }
    if (!editingStoreCopy && !hasTaxTableId) {
      out.push({
        id: "tax_table",
        type: "columns",
        columns: [
          { content: "Tax (GST)", align: "left" },
          { content: "{{tax_total}}", align: "right" },
        ],
      });
    }
    out.push({ type: "feed", lines: Math.max(0, Math.min(6, state.feedLines ?? 3)) });
    out.push({ type: "cut" });
    return out;
  }, [
    layoutBlocks,
    state.storeLogoUrl,
    displayBrandName,
    state.headerTagline,
    state.headerAddress,
    state.headerPhone,
    state.headerGstin,
    state.headerFssai,
    state.headerDrugLic,
    state.invoiceTitle,
    state.upiVpa,
    state.returnPolicyText,
    state.footerThankYou,
    state.feedLines,
    editingStoreCopy,
    activeChannel.print_queue_token,
    activeChannel.counter_stamp,
    channelLabel,
    previewTerminalName,
    previewStaffName,
  ]);

  const fetchServerPreview = useCallback(async () => {
    setLoadingServerPreview(true);
    try {
      const serverBlocks = buildServerTemplateBlocks();
      const res = await fetch("/api/v1/templates/preview", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          kind: "receipt",
          locale: "en",
          driver: "system",
          content: {
            paper_width_mm: effectivePreviewWidthMm,
            blocks: serverBlocks,
          },
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: { html?: string; warnings?: string[] } };
        setServerHtml(body.data?.html || "");
        setServerWarnings(body.data?.warnings || []);
      } else {
        const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setServerWarnings([errBody?.error?.message || `Server preview failed (${res.status}).`]);
      }
    } catch {
      setServerWarnings(["Could not reach server template preview endpoint."]);
    } finally {
      setLoadingServerPreview(false);
    }
  }, [effectivePreviewWidthMm, buildServerTemplateBlocks]);

  useEffect(() => {
    if (previewMode !== "server") return;
    const handle = window.setTimeout(() => {
      void fetchServerPreview();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [previewMode, fetchServerPreview]);

  const load = useCallback(async () => {
    setPreviewDateLabel(
      new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    );

    const requestedStoreId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("store_id")
        : null;
    setQueryStoreId(requestedStoreId);

    const [me, storesRes] = await Promise.all([
      fetch("/api/v1/auth/staff/me", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }),
      fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null),
    ]);

    setLoadError(null);
    if (me.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (me.status === 403) {
      const errBody = (await me.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      setLoadError(
        errBody?.error?.message ??
          errBody?.message ??
          "You don't have permission to view receipt & printer settings. Contact your store owner if you need access.",
      );
      return;
    }
    if (!me.ok) return;

    const meBody = (await me.json()) as {
      data?: {
        user?: { name?: string };
        tenant?: {
          name?: string | null;
          trade_name?: string | null;
          business_name?: string | null;
          logo_url?: string | null;
        };
        store?: {
          id: string;
          name?: string;
          address?: string;
          address_line?: string;
          city?: string;
          logo_url?: string | null;
          location_role?: string;
          type?: string;
        };
        current_terminal?: { name?: string; code?: string };
      };
    };

    type StoreListItem = {
      id: string;
      name?: string;
      address?: string;
      address_line?: string;
      city?: string;
      location_role?: string;
      type?: string;
    };
    let allStores: StoreListItem[] = [];
    if (storesRes?.ok) {
      const storesBody = (await storesRes.json().catch(() => null)) as {
        data?: { stores?: StoreListItem[] };
      } | null;
      if (Array.isArray(storesBody?.data?.stores)) {
        allStores = storesBody.data.stores;
      }
    }

    const matchedStore =
      (requestedStoreId ? allStores.find((s) => s.id === requestedStoreId) : null) ??
      (meBody.data?.store?.id
        ? allStores.find((s) => s.id === meBody.data?.store?.id) ?? meBody.data.store
        : null) ??
      allStores[0];

    const id = requestedStoreId || matchedStore?.id || meBody.data?.store?.id;
    if (!id) return;

    setStoreId(id);
    setActiveLocationName(matchedStore?.name || meBody.data?.store?.name || "");
    const rawRole = matchedStore?.location_role || matchedStore?.type || meBody.data?.store?.location_role || "";
    setActiveLocationRole(rawRole === "warehouse" ? "warehouse" : "store");

    const meTenantBrand = (
      meBody.data?.tenant?.trade_name ||
      meBody.data?.tenant?.business_name ||
      meBody.data?.tenant?.name ||
      ""
    ).trim();
    if (meTenantBrand) setTenantBrandName(meTenantBrand);

    const liveAddress = [
      matchedStore?.address_line || matchedStore?.address || meBody.data?.store?.address_line || meBody.data?.store?.address,
      matchedStore?.city || meBody.data?.store?.city,
    ]
      .filter(Boolean)
      .join(", ");
    const meLogo = sanitizeSafeLogoUrl(meBody.data?.store?.logo_url || meBody.data?.tenant?.logo_url || "");
    if (meLogo) setStoreProfileLogoUrl(meLogo);
    if (meBody.data?.user?.name) {
      setPreviewStaffName(meBody.data.user.name);
    }
    if (meBody.data?.current_terminal?.name) {
      setPreviewTerminalName(meBody.data.current_terminal.name);
    }

    const cleanChannel = (
      base: ChannelPrintConfig,
      inc?: Partial<ChannelPrintConfig>,
      allowA4 = false,
    ): ChannelPrintConfig => ({
      ...base,
      ...(inc ?? {}),
      customer_printer_id: cleanPrinterId(inc?.customer_printer_id ?? base.customer_printer_id),
      counter_printer_id: cleanPrinterId(inc?.counter_printer_id ?? base.counter_printer_id),
      paper_width: normalizeChannelPaperWidth(inc?.paper_width ?? base.paper_width, allowA4),
      template_style: normalizeChannelTemplateStyle(inc?.template_style ?? base.template_style),
    });

    const cleanPackingSlip = (
      base: PackingSlipChannelConfig,
      inc?: Partial<PackingSlipChannelConfig>,
    ): PackingSlipChannelConfig => {
      const normalized = normalizeChannelPaperWidth(inc?.paper_width ?? base.paper_width, false);
      return {
        paper_width: normalized === "a4" ? "default" : normalized,
        template_style: normalizeChannelTemplateStyle(inc?.template_style ?? base.template_style),
      };
    };

    // Hydrate from per-branch localStorage cache ONLY after resolving storeId (prevents cross-branch bleed!)
    let initialBranchState: PrinterSetupState = { ...defaultPrinterState };
    try {
      const saved = window.localStorage.getItem(printerStorageKey(id));
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PrinterSetupState>;
        const cachedDefaultMm = normalizeDefaultRollWidthMm(
          parsed.default_paper_width_mm ?? parsed.activeTemplateTab ?? 80,
        );
        initialBranchState = {
          ...defaultPrinterState,
          ...parsed,
          default_paper_width_mm: cachedDefaultMm,
          default_template_style: normalizeTemplateStyle(
            parsed.default_template_style,
            defaultPrinterState.default_template_style,
          ),
          feedLines:
            typeof parsed.feedLines === "number" && Number.isFinite(parsed.feedLines)
              ? Math.max(0, Math.min(6, Math.round(parsed.feedLines)))
              : defaultPrinterState.feedLines,
          codepage: typeof parsed.codepage === "string" && parsed.codepage.trim() ? parsed.codepage.trim() : "PC437",
          thermal_logo_mode: normalizeThermalLogoMode(parsed.thermal_logo_mode),
          storeLogoUrl: sanitizeSafeLogoUrl(parsed.storeLogoUrl),
          blocks: parsed.blocks && parsed.blocks.length > 0 ? parsed.blocks : defaultPrinterState.blocks,
          store_blocks: parsed.store_blocks?.length ? parsed.store_blocks : [],
          channels: {
            pos: cleanChannel(defaultPrinterState.channels.pos, parsed.channels?.pos, false),
            kiosk: cleanChannel(defaultPrinterState.channels.kiosk, parsed.channels?.kiosk, false),
            online: cleanChannel(defaultPrinterState.channels.online, parsed.channels?.online, true),
            packing_slip: cleanPackingSlip(
              defaultPrinterState.channels.packing_slip,
              parsed.channels?.packing_slip,
            ),
          },
        };
      }
    } catch {
      // ignore local storage parse error
    }
    setState(initialBranchState);

    const [prnRes, itemsRes, terminalsRes, receiptRes] = await Promise.all([
      fetch(`/api/v1/printers?store_id=${encodeURIComponent(id)}`, { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      fetch(`/api/v1/stores/${encodeURIComponent(id)}/items`, { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      fetch(`/api/v1/stores/${encodeURIComponent(id)}/terminals?kind=pos`, { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      fetch(`/api/v1/stores/${encodeURIComponent(id)}/receipt`, { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
    ]);

    if (prnRes?.ok) {
      const prnBody = (await prnRes.json().catch(() => null)) as { data?: Array<Record<string, any>> } | null;
      if (Array.isArray(prnBody?.data)) {
        const livePrinters: HardwarePrinterSummary[] = prnBody.data.map((p) => ({
          id: String(p.id),
          name: String(p.name ?? "Unnamed Printer"),
          role: String(p.connection_params?.role || "Thermal Printer"),
          transport: String(p.transport || "agent"),
          driver: String(p.driver || "escpos"),
          paperWidth: String(p.connection_params?.paper_width || "80mm"),
          ipAddress: p.connection_params?.ip ? String(p.connection_params.ip) : undefined,
          status: p.status === "online" ? "online" : p.status === "offline" ? "offline" : "standby",
        }));
        setHardwarePrinters(livePrinters);
      }
    }

    if (itemsRes?.ok) {
      const itemsBody = (await itemsRes.json().catch(() => null)) as { data?: Array<Record<string, any>> } | null;
      if (Array.isArray(itemsBody?.data)) {
        const active = itemsBody.data
          .filter((item) => (item.status ?? "active") === "active" && Number(item.selling_price_paise ?? 0) > 0)
          .slice(0, 2)
          .map((item) => ({
            id: String(item.id),
            name: String(item.name ?? item.sku ?? "Item"),
            sku: String(item.sku ?? ""),
            hsn: String(item.hsn_code ?? item.hsn ?? ""),
            qty: 1,
            unit_price_paise: Number(item.selling_price_paise ?? 0),
            selling_price_paise: Number(item.selling_price_paise ?? 0),
            mrp_paise: Number(item.mrp_paise ?? item.selling_price_paise ?? 0),
            gst_bps: Number(item.gst_bps ?? 0),
          }));
        setStorePreviewItems(active);
      }
    }

    if (terminalsRes?.ok && !meBody.data?.current_terminal?.name) {
      const termBody = (await terminalsRes.json().catch(() => null)) as {
        data?: { pos_terminals?: Array<{ name?: string }> };
      } | null;
      const firstTermName = termBody?.data?.pos_terminals?.[0]?.name;
      if (firstTermName) {
        setPreviewTerminalName(firstTermName);
      }
    }

    let savedKioskChannel = false;
    if (receiptRes?.ok) {
      const body = (await receiptRes.json()) as {
        data: {
          receipt_footer?: string;
          upi_vpa?: string;
          tenant_settings?: {
            tradeName?: string;
            businessName?: string;
            brandName?: string;
            logoUrl?: string;
            logo_url?: string;
          } | null;
          online_store_settings?: { branding?: { logoUrl?: string } } | null;
          store_profile?: {
            name?: string;
            payee_name?: string;
            address?: string;
            phone?: string;
            gstin?: string;
            upi_vpa?: string;
            logo_url?: string;
          };
          printer_settings?: Partial<PrinterSetupState> | null;
        };
      };
      const resolvedProfileLogo = sanitizeSafeLogoUrl(
        body.data.store_profile?.logo_url ||
          body.data.tenant_settings?.logoUrl ||
          body.data.tenant_settings?.logo_url ||
          body.data.online_store_settings?.branding?.logoUrl ||
          meLogo ||
          "",
      );
      if (resolvedProfileLogo) setStoreProfileLogoUrl(resolvedProfileLogo);

      // Brand name fallback: use tenant tradeName / businessName (NEVER auto-fill with branch city name like "bangalore"!)
      const resolvedBrandName = (
        body.data.tenant_settings?.tradeName ||
        body.data.tenant_settings?.businessName ||
        body.data.tenant_settings?.brandName ||
        meTenantBrand ||
        ""
      ).trim();
      if (resolvedBrandName) setTenantBrandName(resolvedBrandName);

      if (body.data.printer_settings && Object.keys(body.data.printer_settings).length > 0) {
        savedKioskChannel = Boolean(body.data.printer_settings.channels?.kiosk);
        const savedSettings = body.data.printer_settings;
        const resolvedDefaultMm = normalizeDefaultRollWidthMm(
          savedSettings.default_paper_width_mm ?? savedSettings.activeTemplateTab ?? 80,
        );
        const resolvedDefaultStyle = normalizeTemplateStyle(
          savedSettings.default_template_style,
          "standard_gst",
        );
        const resolvedFeedLines =
          typeof savedSettings.feedLines === "number" && Number.isFinite(savedSettings.feedLines)
            ? Math.max(0, Math.min(6, Math.round(savedSettings.feedLines)))
            : 3;
        const resolvedCodepage =
          typeof savedSettings.codepage === "string" && savedSettings.codepage.trim()
            ? savedSettings.codepage.trim()
            : "PC437";
        const resolvedThermalLogoMode = normalizeThermalLogoMode(savedSettings.thermal_logo_mode);

        setState((prev) => {
          const posMerged = cleanChannel(prev.channels.pos, savedSettings.channels?.pos, false);
          const autoPrintReturn = savedSettings.auto_print_return ?? posMerged.auto_print_return ?? true;
          const autoPrintShiftZ = savedSettings.auto_print_shift_z ?? posMerged.auto_print_shift_z ?? true;
          const autoPrintVoid = savedSettings.auto_print_void ?? posMerged.auto_print_void ?? false;
          const merged: PrinterSetupState = {
            ...prev,
            activeTemplateTab:
              resolvedDefaultMm === 56 ? "56mm" : resolvedDefaultMm === 112 ? "112mm" : "80mm",
            default_paper_width_mm: resolvedDefaultMm,
            default_template_style: resolvedDefaultStyle,
            feedLines: resolvedFeedLines,
            codepage: resolvedCodepage,
            thermal_logo_mode: resolvedThermalLogoMode,
            headerStoreName: savedSettings.headerStoreName ?? prev.headerStoreName,
            headerTagline: savedSettings.headerTagline ?? prev.headerTagline,
            headerAddress: savedSettings.headerAddress ?? prev.headerAddress,
            headerPhone: savedSettings.headerPhone ?? prev.headerPhone,
            headerGstin: savedSettings.headerGstin ?? prev.headerGstin,
            headerFssai: savedSettings.headerFssai ?? prev.headerFssai,
            headerDrugLic: savedSettings.headerDrugLic ?? prev.headerDrugLic,
            invoiceTitle: savedSettings.invoiceTitle ?? prev.invoiceTitle,
            upiVpa: savedSettings.upiVpa ?? prev.upiVpa,
            storeLogoUrl: sanitizeSafeLogoUrl(savedSettings.storeLogoUrl ?? (resolvedProfileLogo || prev.storeLogoUrl)),
            returnPolicyText: savedSettings.returnPolicyText ?? prev.returnPolicyText,
            footerThankYou: savedSettings.footerThankYou ?? body.data.receipt_footer ?? prev.footerThankYou,
            auto_print_return: autoPrintReturn,
            auto_print_shift_z: autoPrintShiftZ,
            auto_print_void: autoPrintVoid,
            blocks: savedSettings.blocks && savedSettings.blocks.length > 0 ? savedSettings.blocks : prev.blocks,
            store_blocks: savedSettings.store_blocks?.length ? savedSettings.store_blocks : prev.store_blocks,
            channels: {
              pos: {
                ...posMerged,
                auto_print_return: autoPrintReturn,
                auto_print_shift_z: autoPrintShiftZ,
                auto_print_void: autoPrintVoid,
              },
              kiosk: cleanChannel(prev.channels.kiosk, savedSettings.channels?.kiosk, false),
              online: cleanChannel(prev.channels.online, savedSettings.channels?.online, true),
              packing_slip: cleanPackingSlip(
                prev.channels.packing_slip,
                savedSettings.channels?.packing_slip,
              ),
            },
            kiosk_printing: {
              ...prev.kiosk_printing,
              ...(savedSettings.kiosk_printing ?? {}),
            },
          };
          return merged;
        });
      } else {
        setState((prev) => ({
          ...prev,
          storeLogoUrl: prev.storeLogoUrl || resolvedProfileLogo,
          footerThankYou: body.data.receipt_footer || prev.footerThankYou,
        }));
      }
      const profile = body.data.store_profile;
      const sample = (value: string | null | undefined, samples: string[], live: string) => {
        const current = (value ?? "").trim();
        if (!current || samples.some((item) => item.toLowerCase() === current.toLowerCase())) return live;
        return current;
      };
      setState((prev) => ({
        ...prev,
        // Never overwrite blank headerStoreName with branch city name — only fall back to tenant brand name!
        headerStoreName: sample(
          prev.headerStoreName,
          ["ANNAPURNA SUPERMARKET", "Annapurna Supermarket"],
          resolvedBrandName,
        ),
        headerTagline: sample(prev.headerTagline, ["Fresh Groceries & Daily Essentials"], ""),
        headerAddress: sample(prev.headerAddress, ["Plot 42, Road No. 12, Banjara Hills, Hyderabad - 500034"], profile?.address || liveAddress),
        headerPhone: sample(prev.headerPhone, ["+91 98765 43210"], profile?.phone || ""),
        headerGstin: sample(prev.headerGstin, ["36AABCA1234F1Z5"], profile?.gstin || ""),
        headerFssai: sample(prev.headerFssai, ["13621011000452"], ""),
        upiVpa: sample(prev.upiVpa, ["annapurnastore@icici"], profile?.upi_vpa || ""),
      }));
    } else {
      setState((prev) => ({
        ...prev,
        headerStoreName: prev.headerStoreName || meTenantBrand,
        headerAddress: prev.headerAddress || liveAddress,
      }));
    }

    fetch(`/api/v1/stores/${encodeURIComponent(id)}/kiosk-settings`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((kBody) => {
        const kp = kBody?.data?.kiosk_settings?.printing;
        if (kp) {
          setState((prev) => ({
            ...prev,
            kiosk_printing: { ...prev.kiosk_printing, ...kp },
            channels: savedKioskChannel
              ? prev.channels
              : {
                  ...prev.channels,
                  kiosk: kioskChannelFromPrinting(kp, prev.channels.kiosk),
                },
          }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    void load();
    void refreshAgentStatus();
  }, [load, refreshAgentStatus]);

  function patchChannel(patch: Partial<ChannelPrintConfig>, channel: "pos" | "kiosk" | "online" = previewChannel) {
    setState((current) => {
      const next = { ...current.channels[channel], ...patch };
      if ("auto_counter_on_order" in patch || "counter_receipt" in patch) {
        next.store_copy = Boolean(next.counter_receipt || next.auto_counter_on_order);
      } else if ("store_copy" in patch) {
        next.store_copy = Boolean(patch.store_copy);
      }
      const nextTopLevel: Partial<PrinterSetupState> = {};
      if (channel === "pos") {
        if ("auto_print_return" in patch) nextTopLevel.auto_print_return = Boolean(patch.auto_print_return);
        if ("auto_print_shift_z" in patch) nextTopLevel.auto_print_shift_z = Boolean(patch.auto_print_shift_z);
        if ("auto_print_void" in patch) nextTopLevel.auto_print_void = Boolean(patch.auto_print_void);
      }
      return {
        ...current,
        ...nextTopLevel,
        channels: { ...current.channels, [channel]: next },
      };
    });
  }

  function patchPackingSlipChannel(patch: Partial<PackingSlipChannelConfig>) {
    setState((current) => ({
      ...current,
      channels: {
        ...current.channels,
        packing_slip: {
          ...current.channels.packing_slip,
          ...patch,
        },
      },
    }));
  }

  async function saveAllSettings(nextState = state) {
    const kiosk = nextState.channels.kiosk;
    const pos = nextState.channels.pos;
    const clampedFeed = Math.max(0, Math.min(6, Math.round(Number(nextState.feedLines ?? 3))));
    const normalizedDefaultMm = normalizeDefaultRollWidthMm(nextState.default_paper_width_mm);
    const normalizedDefaultStyle = normalizeTemplateStyle(nextState.default_template_style);

    // Build clean canonical payload — explicitly omitting any dead legacy `routing`, `activeModes`, `printers` keys!
    const synced: PrinterSetupState = {
      activeTemplateTab:
        normalizedDefaultMm === 56 ? "56mm" : normalizedDefaultMm === 112 ? "112mm" : "80mm",
      default_paper_width_mm: normalizedDefaultMm,
      default_template_style: normalizedDefaultStyle,
      feedLines: clampedFeed,
      codepage: (nextState.codepage || "PC437").trim(),
      thermal_logo_mode: normalizeThermalLogoMode(nextState.thermal_logo_mode),
      headerStoreName: nextState.headerStoreName,
      headerTagline: nextState.headerTagline,
      headerAddress: nextState.headerAddress,
      headerPhone: nextState.headerPhone,
      headerGstin: nextState.headerGstin,
      headerFssai: nextState.headerFssai,
      headerDrugLic: nextState.headerDrugLic,
      invoiceTitle: nextState.invoiceTitle,
      upiVpa: nextState.upiVpa,
      storeLogoUrl: sanitizeSafeLogoUrl(nextState.storeLogoUrl),
      returnPolicyText: nextState.returnPolicyText,
      footerThankYou: nextState.footerThankYou,
      auto_print_return: pos.auto_print_return ?? nextState.auto_print_return ?? true,
      auto_print_shift_z: pos.auto_print_shift_z ?? nextState.auto_print_shift_z ?? true,
      auto_print_void: pos.auto_print_void ?? nextState.auto_print_void ?? false,
      blocks: nextState.blocks,
      store_blocks: nextState.store_blocks,
      channels: {
        pos: {
          ...pos,
          paper_width: normalizeChannelPaperWidth(pos.paper_width, false),
          template_style: normalizeChannelTemplateStyle(pos.template_style),
          auto_print_return: pos.auto_print_return ?? nextState.auto_print_return ?? true,
          auto_print_shift_z: pos.auto_print_shift_z ?? nextState.auto_print_shift_z ?? true,
          auto_print_void: pos.auto_print_void ?? nextState.auto_print_void ?? false,
        },
        online: {
          ...nextState.channels.online,
          paper_width: normalizeChannelPaperWidth(nextState.channels.online.paper_width, true),
          template_style: normalizeChannelTemplateStyle(nextState.channels.online.template_style),
        },
        kiosk: {
          ...kiosk,
          paper_width: normalizeChannelPaperWidth(kiosk.paper_width, false),
          template_style: normalizeChannelTemplateStyle(kiosk.template_style),
        },
        packing_slip: {
          paper_width: (() => {
            const w = normalizeChannelPaperWidth(nextState.channels.packing_slip?.paper_width, false);
            return w === "a4" ? "default" : w;
          })(),
          template_style: normalizeChannelTemplateStyle(
            nextState.channels.packing_slip?.template_style,
          ),
        },
      },
      kiosk_printing: {
        ...nextState.kiosk_printing,
        auto_print_kiosk_slip: kiosk.enabled && kiosk.auto_print && kiosk.customer_receipt,
        print_validation_qr: kiosk.print_validation_qr,
        qr_size: kiosk.qr_size,
        print_queue_token_banner: kiosk.print_queue_token,
        print_itemized_lines: kiosk.print_itemized_lines,
        kiosk_slip_copies: kiosk.copies,
        kiosk_slip_instruction: kiosk.qr_instruction,
        auto_print_counter_handover_receipt: kiosk.validation_receipt_on_scan || kiosk.auto_counter_on_order,
        counter_receipt_copies: kiosk.counter_copies,
        print_serving_checklist: kiosk.print_serving_checklist,
        single_use_qr_redemption: kiosk.single_use_qr,
        require_paid_status_on_scan: kiosk.verify_paid_on_scan,
        open_drawer_on_unpaid_scan: kiosk.open_drawer,
        counter_stamp_text: kiosk.counter_stamp,
      },
    };
    setState(synced);
    setSaving(true);
    try {
      if (!storeId) {
        showToast("No active store found. Reload and try again.", "error");
        return;
      }

      const errors: string[] = [];

      const receiptRes = await fetch(`/api/v1/stores/${storeId}/receipt`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          receipt_footer: synced.footerThankYou,
          printer_settings: synced,
        }),
      });
      if (!receiptRes.ok) {
        const errBody = (await receiptRes.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        errors.push(errBody?.error?.message || errBody?.message || `Receipt settings failed (${receiptRes.status})`);
      }

      const kioskRes = await fetch(`/api/v1/stores/${storeId}/kiosk-settings`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token(),
        },
        body: JSON.stringify({
          kiosk_settings: {
            printing: synced.kiosk_printing,
          },
        }),
      });
      if (!kioskRes.ok) {
        const errBody = (await kioskRes.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        errors.push(errBody?.error?.message || errBody?.message || `Kiosk printing sync failed (${kioskRes.status})`);
      }

      const posPrinter = hardwarePrinters.find(
        (printer) => printer.id === synced.channels.pos.customer_printer_id && !printer.id.startsWith("prn-"),
      );
      if (posPrinter) {
        const style: string = synced.channels.pos.cut_style ?? "partial_then_full";
        const profileRes = await fetch(`/api/v1/print-profiles`, {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": token(),
          },
          body: JSON.stringify({
            store_id: storeId,
            document_kind: "receipt",
            printer_id: posPrinter.id,
            driver_name: "escpos",
            cut_mode: style === "full" ? "full" : style === "none" ? "none" : "partial",
            open_drawer_on: synced.channels.pos.open_drawer ? "cash" : "never",
          }),
        });
        if (!profileRes.ok) {
          const errBody = (await profileRes.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
          errors.push(errBody?.error?.message || errBody?.message || `Print profile update failed (${profileRes.status})`);
        }
      }

      if (errors.length > 0) {
        showToast(`Save failed: ${errors.join(" · ")}`, "error");
        return;
      }

      window.localStorage.setItem(printerStorageKey(storeId), JSON.stringify(synced));
      showToast("Printer setup saved.", "ok");
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : "Network error while saving printer setup.", "error");
    } finally {
      setSaving(false);
    }
  }

  function isBlockEnabled(id: string) {
    return layoutBlocks.find((b) => b.id === id)?.enabled ?? (id === "validation_qr" && editingStoreCopy);
  }

  function buildSharedReceiptHtml(): string {
    const activeOrder = selectedLiveOrder ?? SAMPLE_RECEIPT_ORDER;
    return renderReceiptHtml(activeOrder, {
      storeName: displayBrandName,
      brandName: tenantBrandName || undefined,
      storeAddress: state.headerAddress || undefined,
      storePhone: state.headerPhone || undefined,
      gstin: state.headerGstin || undefined,
      fssai: state.headerFssai || undefined,
      invoiceTitle: editingStoreCopy ? `${channelLabel} Store Copy` : state.invoiceTitle || "TAX INVOICE",
      returnPolicyText: state.returnPolicyText || undefined,
      footerMessage: state.footerThankYou || undefined,
      paperWidthMm: effectivePreviewWidthMm,
      templateStyle: effectiveTemplateStyle,
      copyMode: editingStoreCopy ? "packing_slip" : "customer",
      printQueueToken: activeChannel.print_queue_token,
      counterStamp: editingStoreCopy ? activeChannel.counter_stamp || undefined : undefined,
      printServingChecklist: activeChannel.print_serving_checklist,
      showLogo: isBlockEnabled("store_logo") && state.thermal_logo_mode !== "off",
      logoUrl: sanitizeSafeLogoUrl(state.storeLogoUrl) || undefined,
      showLineItems: isBlockEnabled("line_items"),
      showTaxBreakdown: isBlockEnabled("gst_breakup"),
      showPaymentTender: isBlockEnabled("payment_tender"),
      showFooterPolicy: isBlockEnabled("footer_policy"),
      showOrderNote: true,
      showSku: isBlockEnabled("item_hsn_sku"),
      showHsn: isBlockEnabled("item_hsn_sku"),
    });
  }

  async function triggerTestPrint(kind: "receipt" | "label" = "receipt", printerId?: string) {
    if (!storeId) return;

    const targetPrinterId =
      printerId || hardwarePrinters.find((p) => p.status === "online")?.id || hardwarePrinters[0]?.id;
    const sharedHtml = buildSharedReceiptHtml();

    if (kind === "receipt" && (!isAgentOnline || !targetPrinterId) && typeof window !== "undefined") {
      const popup = window.open("", "_blank", "width=560,height=680");
      if (!popup) {
        showToast("Popup blocked by browser. Allow popups to preview the test receipt.", "warning");
        return;
      }
      // renderReceiptHtml() already outputs a full HTML document; sanitizeReceiptHtml() extracts
      // and allowlist-sanitizes the body fragment so we emit ONE clean document with zero inline scripts (R2-C07).
      const safeBodyHtml = sanitizeReceiptHtml(sharedHtml);
      const isA4 = effectivePreviewWidthMm >= 200;
      const baseFontPx = isA4 ? 12.5 : effectivePreviewWidthMm <= 58 ? 10.5 : 11.5;
      popup.document.open();
      popup.document.write(
        `<!doctype html><html><head><meta charset="utf-8" /><title>Receipt Test Print</title></head><body style="margin:0;padding:${isA4 ? 18 : 12}px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:${baseFontPx}px;color:#111;background:#fff;width:${effectivePreviewWidthPx}px;box-sizing:border-box;">${safeBodyHtml}</body></html>`,
      );
      popup.document.close();
      const triggerBrowserPrint = () => {
        try {
          popup.focus();
          popup.print();
        } catch {
          // ignore cross-window focus/print cancellation
        }
      };
      if (popup.document.readyState === "complete") {
        window.setTimeout(triggerBrowserPrint, 120);
      } else {
        popup.addEventListener("load", triggerBrowserPrint, { once: true });
      }
      showToast("Opened browser test receipt preview.", "ok");
      return;
    }

    if (targetPrinterId && !targetPrinterId.startsWith("prn-")) {
      try {
        const res = await fetch(`/api/v1/printers/${targetPrinterId}/test-print`, {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": token(),
          },
          body: JSON.stringify({ rendered_html: sharedHtml }),
        });
        if (res.ok) {
          showToast("Test print dispatched to printer.", "ok");
          return;
        }
      } catch {
        // Fallback to queueing print-jobs below
      }
    }

    const jobRes = await fetch("/api/v1/print-jobs", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": token(),
      },
      body: JSON.stringify({
        kind,
        cut: "partial",
        drawer: false,
        store_id: storeId,
        purpose: "test",
        printer_id: targetPrinterId,
      }),
    }).catch(() => null);

    if (jobRes?.ok) {
      showToast("Test print job queued.", "ok");
    } else {
      showToast("Could not queue test print job.", "error");
    }
  }

  function updateBlock(id: string, patch: Partial<ReceiptBlock>) {
    setState((prev) => {
      const source = editingStoreCopy
        ? prev.store_blocks.length > 0
          ? prev.store_blocks
          : buildDefaultStoreBlocks(prev.blocks)
        : prev.blocks;
      const next = source.map((block) => (block.id === id ? { ...block, ...patch } : block));
      return editingStoreCopy ? { ...prev, store_blocks: next } : { ...prev, blocks: next };
    });
  }

  function moveBlock(index: number, delta: -1 | 1) {
    setState((prev) => {
      const source = editingStoreCopy
        ? prev.store_blocks.length > 0
          ? [...prev.store_blocks]
          : buildDefaultStoreBlocks(prev.blocks)
        : [...prev.blocks];
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= source.length) return prev;
      const [moved] = source.splice(index, 1);
      source.splice(nextIdx, 0, moved);
      return editingStoreCopy ? { ...prev, store_blocks: source } : { ...prev, blocks: source };
    });
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveAllSettings(state);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state]);

  function blockStyle(block: ReceiptBlock) {
    const size =
      block.fontSize === "L" ? "text-[13.5px]" : block.fontSize === "M" ? "text-[12px]" : "text-[10.5px]";
    const align =
      block.align === "left" ? "text-left" : block.align === "right" ? "text-right" : "text-center";
    const weight = block.bold ? "font-semibold" : "font-normal";
    return `${size} ${align} ${weight}`;
  }

  // Derive active preview items & real GST figures from selected live order or store items
  const activeCanvasItems: PreviewItem[] = useMemo(() => {
    if (selectedLiveOrder && selectedLiveOrder.items.length > 0) {
      const taxableOrderBase = Math.max(
        1,
        selectedLiveOrder.subtotal_paise - (selectedLiveOrder.discount_paise ?? 0),
      );
      const effectiveOrderGstBps =
        selectedLiveOrder.tax_paise && selectedLiveOrder.tax_paise > 0
          ? Math.round((selectedLiveOrder.tax_paise / taxableOrderBase) * 10000)
          : 0;
      return selectedLiveOrder.items.map((it, idx) => ({
        id: `${selectedLiveOrder.id}-${idx}`,
        name: it.name,
        sku: it.sku || "",
        hsn: it.hsn || "",
        qty: it.qty || 1,
        unit_price_paise: it.unit_price_paise,
        selling_price_paise: it.line_total_paise,
        mrp_paise: it.line_total_paise,
        gst_bps: effectiveOrderGstBps,
      }));
    }
    if (storePreviewItems.length > 0) {
      return storePreviewItems;
    }
    return SAMPLE_RECEIPT_ORDER.items.map((it, idx) => ({
      id: `sample-${idx}`,
      name: it.name,
      sku: it.sku || "",
      hsn: it.hsn || "",
      qty: it.qty,
      unit_price_paise: it.unit_price_paise,
      selling_price_paise: it.line_total_paise,
      mrp_paise: Math.round(it.line_total_paise * 1.1),
      gst_bps: 500,
    }));
  }, [selectedLiveOrder, storePreviewItems]);

  const previewSubtotalPaise = selectedLiveOrder
    ? selectedLiveOrder.subtotal_paise
    : activeCanvasItems.reduce((sum, item) => sum + item.selling_price_paise, 0);
  const previewDiscountPaise = selectedLiveOrder ? (selectedLiveOrder.discount_paise ?? 0) : 0;
  const previewTotalPaise = selectedLiveOrder
    ? selectedLiveOrder.total_paise
    : Math.max(0, previewSubtotalPaise - previewDiscountPaise);
  const previewMrpTotalPaise = activeCanvasItems.reduce(
    (sum, item) => sum + Math.max(item.mrp_paise, item.selling_price_paise),
    0,
  );
  const previewSavingsPaise = Math.max(0, previewMrpTotalPaise - previewTotalPaise + previewDiscountPaise);
  const previewGstPaise = selectedLiveOrder
    ? (selectedLiveOrder.tax_paise ?? 0)
    : activeCanvasItems.reduce((sum, item) => {
        const rate = item.gst_bps / 10000;
        return sum + (rate > 0 ? Math.round(item.selling_price_paise - item.selling_price_paise / (1 + rate)) : 0);
      }, 0);
  const previewTaxablePaise = selectedLiveOrder
    ? Math.max(0, previewSubtotalPaise - previewDiscountPaise)
    : Math.max(0, previewTotalPaise - previewGstPaise);
  const previewCgstPaise = Math.floor(previewGstPaise / 2);
  const previewSgstPaise = previewGstPaise - previewCgstPaise;
  const previewEffectiveGstPct =
    previewTaxablePaise > 0 && previewGstPaise > 0
      ? Math.round((previewGstPaise / previewTaxablePaise) * 1000) / 10
      : 0;
  const previewTotalQty = activeCanvasItems.reduce((sum, item) => sum + (item.qty || 1), 0);
  const previewMonogram =
    (displayBrandName || previewTerminalName || "S").trim().slice(0, 1).toUpperCase() || "S";
  const previewOrderNumber = selectedLiveOrder?.number || "PREVIEW";
  const previewOrderToken = selectedLiveOrder?.token ? String(selectedLiveOrder.token) : "001";
  const previewCustomerLabel = selectedLiveOrder?.customer_name || "Walk-in Customer";
  const previewPaymentLabel = selectedLiveOrder?.payment_method || "Cash";

  const customerChannels = (["pos", "kiosk", "online"] as const).filter((ch) => state.channels[ch].customer_receipt);
  const storeCopyChannels = (["pos", "kiosk", "online"] as const).filter((ch) =>
    ch === "kiosk"
      ? Boolean(state.channels.kiosk.validation_receipt_on_scan || state.channels.kiosk.auto_counter_on_order)
      : Boolean(state.channels[ch].store_copy ?? state.channels[ch].counter_receipt ?? state.channels[ch].auto_counter_on_order),
  );
  const hasSavedPrinter = hardwarePrinters.length > 0;

  function renderCanvasBlock(block: ReceiptBlock) {
    if (!block.enabled) return null;
    const style = blockStyle(block);
    const alignFlex =
      block.align === "left" ? "justify-start" : block.align === "right" ? "justify-end" : "justify-center";

    switch (block.id) {
      case "store_logo": {
        if (state.thermal_logo_mode === "off") return null;
        const safeLogoUrl = sanitizeSafeLogoUrl(state.storeLogoUrl);
        return (
          <div key={block.id} className={`mb-2 flex ${alignFlex}`}>
            {safeLogoUrl ? (
              <img
                src={safeLogoUrl}
                alt={displayBrandName}
                className="max-h-12 max-w-[140px] object-contain"
              />
            ) : (
              <div className="grid h-10 w-10 place-items-center rounded-full border-2 border-slate-900 text-sm font-semibold">
                {previewMonogram}
              </div>
            )}
          </div>
        );
      }

      case "store_identity":
        return (
          <div key={block.id} className={style}>
            <p className="tracking-tight uppercase">{displayBrandName}</p>
            {state.headerTagline && !editingStoreCopy ? (
              <p className="text-[10px] font-normal text-slate-600">{state.headerTagline}</p>
            ) : null}
          </div>
        );

      case "store_contact":
        if (!state.headerAddress && !state.headerPhone) return null;
        return (
          <div key={block.id} className={`mt-1 text-slate-700 ${style}`}>
            {state.headerAddress ? <p>{state.headerAddress}</p> : null}
            {state.headerPhone ? <p>Ph: {state.headerPhone}</p> : null}
          </div>
        );

      case "tax_licences":
        if (!state.headerGstin && !state.headerFssai && !state.headerDrugLic) return null;
        return (
          <div key={block.id} className={`mt-1.5 border-t border-dashed border-slate-300 pt-1.5 ${style}`}>
            {state.headerGstin ? <p>GSTIN: {state.headerGstin}</p> : null}
            {state.headerFssai ? <p>FSSAI: {state.headerFssai}</p> : null}
            {state.headerDrugLic ? <p>DL No: {state.headerDrugLic}</p> : null}
          </div>
        );

      case "invoice_banner":
        return (
          <div key={block.id} className="my-2">
            <div className={`border-y border-dashed border-slate-400 py-1 tracking-widest uppercase ${style}`}>
              {previewCopy === "counter" ? `${channelLabel} store copy` : state.invoiceTitle || "TAX INVOICE"}
            </div>
            <div className="mt-1 text-center text-[9px] font-semibold uppercase tracking-wider text-slate-500">
              {channelLabel} · {previewCopy === "customer" ? "Customer receipt" : "Store receipt"}
            </div>
            {previewCopy === "counter" && activeChannel.counter_stamp ? (
              <div className="mt-1.5 border border-slate-900 px-2 py-1 text-center text-[9px] font-semibold uppercase">
                {activeChannel.counter_stamp}
              </div>
            ) : null}
            {previewCopy === "customer" && activeChannel.print_queue_token ? (
              <div className="mt-1.5 border border-slate-900 bg-slate-900 py-1 text-center text-white">
                <div className="text-[8px] uppercase tracking-widest">Token</div>
                <div className="text-sm font-semibold">#{previewOrderToken}</div>
              </div>
            ) : null}
          </div>
        );

      case "validation_qr":
        return (
          <div key={block.id} className={`my-2 flex flex-col items-center ${style}`}>
            <div className="grid size-16 place-items-center border border-slate-900 text-[8px] font-semibold">
              <QrCode size={42} className="text-slate-900" />
            </div>
            <span className="mt-0.5 text-[8.5px] text-slate-600">KSK-{previewOrderNumber}</span>
          </div>
        );

      case "invoice_meta":
        return (
          <div key={block.id} className={`space-y-0.5 ${style}`}>
            <div className="flex justify-between gap-2">
              <span>Bill No: {previewOrderNumber}</span>
              <span>{previewDateLabel || "—"}</span>
            </div>
          </div>
        );

      case "register_cashier":
        return (
          <div key={block.id} className={`flex justify-between text-slate-600 ${style}`}>
            <span>Reg: {previewTerminalName || "Register"}</span>
            <span>Cashier: {previewStaffName || "Staff"}</span>
          </div>
        );

      case "customer_info":
        return (
          <div key={block.id} className={`mt-1 border-t border-dashed border-slate-300 pt-1 ${style}`}>
            <p>Customer: {previewCustomerLabel}</p>
          </div>
        );

      case "line_items":
        return (
          <div key={block.id} className="mt-2 border-t border-dashed border-slate-400 pt-1.5">
            <div className="flex justify-between border-b border-dashed border-slate-300 pb-1 text-[10px] font-semibold uppercase">
              <span>Item</span>
              <span>Qty × Rate</span>
              <span>Amt</span>
            </div>
            <div className={`divide-y divide-dashed divide-slate-200 ${style}`}>
              {activeCanvasItems.length === 0 ? (
                <div className="py-2 text-center text-[10px] text-slate-500">No store products yet</div>
              ) : (
                activeCanvasItems.map((item, idx) => {
                  const subParts: string[] = [];
                  if (isBlockEnabled("item_hsn_sku") && item.sku) subParts.push(`SKU:${item.sku}`);
                  if (isBlockEnabled("item_hsn_sku") && item.hsn) subParts.push(`HSN:${item.hsn}`);
                  if (isBlockEnabled("item_hsn_sku") && !editingStoreCopy && item.gst_bps > 0) {
                    subParts.push(`GST:${item.gst_bps / 100}%`);
                  }
                  if (isBlockEnabled("item_mrp_savings") && item.mrp_paise > item.selling_price_paise) {
                    subParts.push(`MRP ${formatInrPaise(item.mrp_paise)}`);
                  }
                  return (
                    <div key={item.id} className="py-1.5">
                      <div className="flex justify-between gap-2 font-semibold">
                        <span>
                          {editingStoreCopy && activeChannel.print_serving_checklist ? "[ ] " : ""}
                          {idx + 1}. {item.name}
                        </span>
                        <span className="shrink-0">{formatInrPaise(item.selling_price_paise)}</span>
                      </div>
                      <div className="flex justify-between gap-2 text-[9.5px] font-normal text-slate-600">
                        <span className="truncate">{subParts.join(" · ")}</span>
                        <span className="shrink-0">
                          {item.qty} × {formatInrPaise(item.unit_price_paise)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );

      case "item_hsn_sku":
      case "item_mrp_savings":
        return null;

      case "subtotal_discounts":
        return (
          <div key={block.id} className={`mt-1.5 border-t border-dashed border-slate-400 pt-1.5 space-y-0.5 ${style}`}>
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatInrPaise(previewSubtotalPaise)}</span>
            </div>
            <div className="flex justify-between">
              <span>Bill Discount</span>
              <span>{previewDiscountPaise > 0 ? `-${formatInrPaise(previewDiscountPaise)}` : "₹0.00"}</span>
            </div>
          </div>
        );

      case "gst_breakup":
        return (
          <div key={block.id} className={`mt-1.5 border-t border-dashed border-slate-300 pt-1 text-slate-600 ${style}`}>
            <div className="flex justify-between font-semibold text-[9.5px]">
              <span>{previewEffectiveGstPct > 0 ? `GST ${previewEffectiveGstPct}%` : "GST"}</span>
              <span>Taxable</span>
              <span>CGST</span>
              <span>SGST</span>
            </div>
            <div className="flex justify-between text-[9.5px]">
              <span>Tax</span>
              <span>{formatInrPaise(previewTaxablePaise)}</span>
              <span>{formatInrPaise(previewCgstPaise)}</span>
              <span>{formatInrPaise(previewSgstPaise)}</span>
            </div>
          </div>
        );

      case "grand_total":
        return (
          <div key={block.id} className={`my-2 flex items-center justify-between border-y-2 border-slate-900 py-1.5 ${style}`}>
            <span>NET PAYABLE</span>
            <span>{formatInrPaise(previewTotalPaise)}</span>
          </div>
        );

      case "items_qty_summary":
        return (
          <p key={block.id} className={style}>
            Items: {activeCanvasItems.length} | Total Qty: {previewTotalQty}
          </p>
        );

      case "savings_highlight":
        if (previewSavingsPaise <= 0) return null;
        return (
          <div key={block.id} className={`my-2 rounded border border-slate-900 px-2 py-1 ${style}`}>
            ★ YOU SAVED {formatInrPaise(previewSavingsPaise)} ON THIS BILL! ★
          </div>
        );

      case "payment_tender":
        return (
          <div key={block.id} className={`mt-1.5 border-t border-dashed border-slate-300 pt-1 ${style}`}>
            <div className="flex justify-between">
              <span>Paid via {previewPaymentLabel}</span>
              <span>{formatInrPaise(previewTotalPaise)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Change Returned</span>
              <span>₹0.00</span>
            </div>
          </div>
        );

      case "loyalty_khata":
        return (
          <p key={block.id} className={`mt-1.5 text-slate-600 ${style}`}>
            Loyalty Points Balance Shown at Checkout
          </p>
        );

      case "upi_qr_code":
        return (
          <div key={block.id} className={`mt-3 flex flex-col items-center border-t border-dashed border-slate-300 pt-2.5 ${style}`}>
            <p className="text-[9.5px] font-semibold uppercase">Scan &amp; Pay via UPI</p>
            <div className="my-1.5 grid h-20 w-20 place-items-center rounded border border-slate-900 bg-slate-50">
              <QrCode size={56} className="text-slate-900" />
            </div>
            {state.upiVpa ? <p className="text-[9px] text-slate-600">{state.upiVpa}</p> : null}
          </div>
        );

      case "invoice_barcode":
        return (
          <div key={block.id} className="mt-2.5 flex flex-col items-center pt-1">
            <div className="flex h-8 items-stretch justify-center gap-[1.5px]">
              {Array.from({ length: 32 }).map((_, idx) => (
                <span
                  key={idx}
                  className="bg-slate-900"
                  style={{ width: idx % 3 === 0 ? "2.5px" : "1.5px" }}
                />
              ))}
            </div>
            <p className="mt-0.5 text-[9px] tracking-[0.25em]">{previewOrderNumber}</p>
          </div>
        );

      case "footer_policy":
        return (
          <div key={block.id} className={`mt-2.5 border-t border-dashed border-slate-300 pt-2 text-slate-600 ${style}`}>
            <p>{state.returnPolicyText}</p>
            <p className="mt-1 font-semibold text-slate-900">{state.footerThankYou}</p>
          </div>
        );

      default:
        return null;
    }
  }

  return (
    <div className="space-y-6 pb-24" data-unsaved-scope data-unsaved-label="Receipt & printing">
      {/* =====================================================================
          HEADER
         ===================================================================== */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Printer size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Receipt &amp; printing
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
              Design what customers and store staff see on thermal printers — preview live, then save.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${
                  activeLocationRole === "warehouse"
                    ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-300"
                    : "border-accent/25 bg-accent-soft text-accent-strong"
                }`}
              >
                {activeLocationRole === "warehouse" ? <Building2 size={12} /> : <StoreIcon size={12} />}
                {activeLocationRole === "warehouse" ? "Warehouse" : "Retail Store"}
                {activeLocationName ? ` · ${activeLocationName}` : ""}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                  hasSavedPrinter
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                }`}
              >
                <span className={`size-1.5 rounded-full ${hasSavedPrinter ? "bg-emerald-500" : "bg-amber-500"}`} />
                Connected printers <strong className="font-semibold">{hardwarePrinters.length}</strong>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium ${
                  isAgentOnline
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-line bg-surface text-muted"
                }`}
              >
                <span className={`size-1.5 rounded-full ${isAgentOnline ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`} />
                Print agent <strong className="font-semibold">{isAgentOnline ? "Online" : "Offline"}</strong>
                <button
                  type="button"
                  onClick={() => void refreshAgentStatus()}
                  title="Refresh Print Agent Status"
                  className="ml-0.5 cursor-pointer text-muted hover:text-ink"
                >
                  <RefreshCw size={10} />
                </button>
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          <Link
            href={printersHref}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <Printer size={14} className="text-muted" />
            Manage Hardware in Printers &rarr;
          </Link>
        </div>
      </div>

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {/* =====================================================================
          PRINT DELIVERY PIPELINE STATUS STRIP + CONNECTED PRINTERS SUMMARY
         ===================================================================== */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Live 3-Tier Delivery Pipeline Status */}
        <section className="rounded-2xl border border-line bg-surface p-4 shadow-2xs lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-line">
            <div>
              <h2 className="text-[13.5px] font-semibold text-ink">Print Delivery Pipeline Status</h2>
              <p className="text-[11.5px] text-muted">
                Automatic 3-tier progressive fallback: Print Agent &rarr; Direct WebUSB &rarr; Browser Print.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshAgentStatus()}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <RefreshCw size={12} />
                Check
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPairModal(true);
                  setPairingStatus(null);
                  setLocalAuthFallbackCmd(null);
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-accent-btn px-3 text-[11.5px] font-semibold text-accent-ink transition hover:opacity-95"
              >
                <Zap size={12} />
                {deviceToken ? "Agent Paired ✓" : "Pair Print Agent"}
              </button>
            </div>
          </div>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-surface-muted/30 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex size-7 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <Network size={14} />
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    isAgentOnline
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : "bg-surface text-muted border border-line"
                  }`}
                >
                  <span className={`size-1.5 rounded-full ${isAgentOnline ? "bg-emerald-500" : "bg-slate-400"}`} />
                  {isAgentOnline ? "Online" : "Offline"}
                </span>
              </div>
              <p className="mt-2 text-[12px] font-semibold text-ink">1. Go Print Agent</p>
              <p className="text-[11px] text-muted">
                {deviceToken ? "Browser paired for silent LAN/USB" : "Not paired on this browser yet"}
              </p>
            </div>

            <div className="rounded-xl border border-line bg-surface-muted/30 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex size-7 items-center justify-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                  <Usb size={14} />
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    webUsbDeviceCount > 0
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : webUsbSupported
                        ? "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                        : "bg-surface text-muted border border-line"
                  }`}
                >
                  {webUsbDeviceCount > 0 ? `${webUsbDeviceCount} paired` : webUsbSupported ? "Ready" : "Unavailable"}
                </span>
              </div>
              <p className="mt-2 text-[12px] font-semibold text-ink">2. Direct WebUSB</p>
              <p className="text-[11px] text-muted">
                {webUsbSupported ? "Direct ESC/POS over Chrome/Edge USB" : "Requires Chrome or Edge browser"}
              </p>
            </div>

            <div className="rounded-xl border border-line bg-surface-muted/30 p-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex size-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <Monitor size={14} />
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                  Ready
                </span>
              </div>
              <p className="mt-2 text-[12px] font-semibold text-ink">3. Browser Fallback</p>
              <p className="text-[11px] text-muted">Thermal HTML dialog via OS drivers</p>
            </div>
          </div>
        </section>

        {/* Read-only Connected Printers Summary Card */}
        <section className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-line">
              <div>
                <h2 className="text-[13.5px] font-semibold text-ink">Connected Printers</h2>
                <p className="text-[11.5px] text-muted">Live hardware registered to this store.</p>
              </div>
              <Link
                href={printersHref}
                className="text-[11.5px] font-semibold text-accent hover:underline"
              >
                Manage Hardware in Printers &rarr;
              </Link>
            </div>

            {hardwarePrinters.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-line bg-surface-muted/30 px-3.5 py-5 text-center">
                <p className="text-[12px] font-medium text-ink">No hardware printers configured yet</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Add LAN, USB, Bluetooth, or Label printers on the Printers page.
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-2 max-h-[136px] overflow-y-auto pr-1">
                {hardwarePrinters.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/25 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-ink">{p.name}</p>
                      <p className="truncate text-[11px] text-muted">
                        {p.driver.toUpperCase()} · {p.paperWidth}
                        {p.ipAddress ? ` · ${p.ipAddress}` : ""}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                        p.status === "online"
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : p.status === "offline"
                            ? "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                      }`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          p.status === "online"
                            ? "bg-emerald-500"
                            : p.status === "offline"
                              ? "bg-rose-500"
                              : "bg-amber-500"
                        }`}
                      />
                      {p.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* =====================================================================
          SECTION 1: PRINT SLIPS
         ===================================================================== */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14.5px] font-semibold text-ink">Print slips</h2>
            <p className="text-[12.5px] text-muted">
              Toggle slips for the active channel (<strong className="text-ink">{channelLabel}</strong>), then pick one to design.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
            {(
              [
                ["pos", "POS"],
                ["kiosk", "Kiosk"],
                ["online", "Online"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPreviewChannel(id)}
                className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer ${
                  previewChannel === id
                    ? "bg-accent-btn text-accent-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {(
            [
              {
                id: "customer" as const,
                copyKey: "customer" as const,
                title: "Customer receipt",
                description:
                  previewChannel === "kiosk"
                    ? "Stage 1: Prepaid Kiosk slip with validation QR code printed at the Kiosk."
                    : "Full customer tax invoice & bill on the channels you choose.",
                icon: Receipt,
                channels: customerChannels,
                borderActive: "border-accent ring-1 ring-accent/20",
                borderIdle: "border-line hover:border-accent/40",
                iconBg: "bg-accent text-accent-ink",
                toggleOn: "bg-accent",
                btnBg: "bg-accent-btn text-accent-ink hover:opacity-95",
              },
              {
                id: "store" as const,
                copyKey: "counter" as const,
                title: "Store copy / SDS",
                description:
                  previewChannel === "kiosk"
                    ? "Stage 2: Counter handover slip printed when staff scan the Kiosk QR."
                    : "Counter & Store Display packing slip with checklist and validation QR.",
                icon: Ticket,
                channels: storeCopyChannels,
                borderActive: "border-sky-400 ring-1 ring-sky-400/25 dark:border-sky-500",
                borderIdle: "border-line hover:border-sky-300 dark:hover:border-sky-700",
                iconBg: "bg-sky-600 text-white",
                toggleOn: "bg-sky-600",
                btnBg: "bg-sky-600 text-white hover:bg-sky-700",
              },
            ] as const
          ).map((card) => {
            const Icon = card.icon;
            const isEditing = previewCopy === card.copyKey;
            const on =
              card.id === "customer"
                ? activeChannel.customer_receipt
                : previewChannel === "kiosk"
                  ? Boolean(activeChannel.validation_receipt_on_scan || activeChannel.auto_counter_on_order)
                  : Boolean(activeChannel.store_copy ?? activeChannel.counter_receipt);

            return (
              <div
                key={card.id}
                className={`rounded-2xl border bg-surface p-4 shadow-2xs transition ${
                  isEditing ? card.borderActive : card.borderIdle
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className={`grid size-10 shrink-0 place-items-center rounded-xl shadow-2xs ${card.iconBg}`}>
                      <Icon size={18} />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-[14px] font-semibold text-ink">{card.title}</h3>
                        <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted">
                          {channelLabel}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted">{card.description}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`Toggle ${card.title} for ${channelLabel}`}
                    onClick={() => {
                      const next = !on;
                      if (card.id === "customer") {
                        patchChannel({ customer_receipt: next });
                      } else if (previewChannel === "kiosk") {
                        patchChannel({
                          validation_receipt_on_scan: next,
                          print_validation_qr: next ? true : activeChannel.print_validation_qr,
                        });
                      } else {
                        patchChannel({
                          store_copy: next,
                          counter_receipt: next,
                          auto_counter_on_order: next,
                          print_validation_qr: next || activeChannel.print_validation_qr,
                        });
                      }
                    }}
                    className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                      on ? card.toggleOn : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                        on ? "left-5" : "left-0.5"
                      }`}
                    />
                  </button>
                </div>

                {/* Metadata rows */}
                <div className="mt-4 space-y-2 border-t border-line pt-3 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Printer</span>
                    {hasSavedPrinter ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 size={13} />
                        Ready
                      </span>
                    ) : (
                      <Link
                        href={printersHref}
                        className="inline-flex items-center gap-1 font-semibold text-amber-600 hover:underline dark:text-amber-400"
                      >
                        Set up &rarr;
                      </Link>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Prints from</span>
                    {card.channels.length > 0 ? (
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {card.channels.map((ch) => (
                          <span
                            key={ch}
                            className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink capitalize"
                          >
                            {ch === "pos" ? "POS" : ch === "kiosk" && card.id === "store" ? "Kiosk (on QR scan)" : ch}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="font-medium text-amber-700 dark:text-amber-400">No channels selected</span>
                    )}
                  </div>
                </div>

                {/* Bottom Action Row */}
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewCopy(card.copyKey);
                      document.getElementById("receipt-studio-anchor")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className={`inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition ${
                      isEditing
                        ? "border border-line bg-surface-muted/60 text-ink"
                        : card.btnBg
                    }`}
                  >
                    {isEditing ? (
                      <>
                        <Edit3 size={13} className="text-muted" />
                        Editing below
                      </>
                    ) : (
                      <>
                        Edit layout
                        <ArrowRight size={13} />
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void triggerTestPrint("receipt")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted"
                  >
                    <Play size={12} className="text-muted" />
                    Test print
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* =====================================================================
          SECTION 2: WHERE & HOW IT PRINTS
         ===================================================================== */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
              <Printer size={17} />
            </span>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink">Where &amp; how it prints</h2>
              <p className="text-[12px] text-muted">
                Pick which channels print each slip and set your thermal paper roll width.
              </p>
            </div>
          </div>
        </div>

        {/* Stacked Layout: Where to print + Full-Width Per-Channel Paper Width & Template Matrix */}
        <div className="space-y-5">
          {/* Panel 1: Where to print */}
          <div className="rounded-xl border border-line bg-surface-muted/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink">Where to print</h3>
                <p className="text-[11.5px] text-muted">
                  Turn customer receipt and store copy on or off for each ordering channel.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "both", label: "Both", cust: true, store: true },
                    { id: "customer_only", label: "Customer", cust: true, store: false },
                    { id: "store_only", label: "Store only", cust: false, store: true },
                  ] as const
                ).map((preset) => {
                  const storeActive =
                    previewChannel === "kiosk"
                      ? Boolean(activeChannel.validation_receipt_on_scan || activeChannel.auto_counter_on_order)
                      : Boolean(activeChannel.store_copy ?? activeChannel.counter_receipt ?? activeChannel.auto_counter_on_order);
                  const isActive = activeChannel.customer_receipt === preset.cust && storeActive === preset.store;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        previewChannel === "kiosk"
                          ? patchChannel({
                              customer_receipt: preset.cust,
                              validation_receipt_on_scan: preset.store,
                              auto_counter_on_order: false,
                              store_copy: false,
                              print_validation_qr: preset.store || activeChannel.print_validation_qr,
                            })
                          : patchChannel({
                              customer_receipt: preset.cust,
                              store_copy: preset.store,
                              counter_receipt: preset.store,
                              auto_counter_on_order: preset.store,
                              print_validation_qr: preset.store || activeChannel.print_validation_qr,
                            })
                      }
                      className={`cursor-pointer rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold transition ${
                        isActive
                          ? "border-accent/40 bg-accent-soft text-accent-strong"
                          : "border-line bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <table className="mt-3 w-full text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  <th className="py-2">Channel</th>
                  <th className="py-2 text-center text-accent-strong">Customer receipt</th>
                  <th className="py-2 text-center text-sky-600 dark:text-sky-400">Store copy / SDS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(
                  [
                    ["pos", "POS", "Counter & register thermal printers"],
                    ["kiosk", "Kiosk", "2-stage: Kiosk QR slip → Counter scan handover"],
                    ["online", "Online", "Storefront / web delivery & pickup"],
                  ] as const
                ).map(([id, label, hint]) => {
                  const channel = state.channels[id];
                  const storeOn =
                    id === "kiosk"
                      ? Boolean(channel.validation_receipt_on_scan || channel.auto_counter_on_order)
                      : Boolean(channel.store_copy ?? channel.counter_receipt ?? channel.auto_counter_on_order);
                  const setCopy = (customer: boolean | null, store: boolean | null) =>
                    setState((current) => ({
                      ...current,
                      channels: {
                        ...current.channels,
                        [id]: {
                          ...current.channels[id],
                          ...(customer === null ? {} : { customer_receipt: customer }),
                          ...(store === null
                            ? {}
                            : id === "kiosk"
                              ? {
                                  validation_receipt_on_scan: store,
                                  auto_counter_on_order: false,
                                  store_copy: false,
                                  print_validation_qr: store || current.channels[id].print_validation_qr,
                                }
                              : {
                                  store_copy: store,
                                  counter_receipt: store,
                                  auto_counter_on_order: store,
                                  print_validation_qr: store || current.channels[id].print_validation_qr,
                                }),
                        },
                      },
                    }));
                  return (
                    <tr key={id}>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => setPreviewChannel(id)}
                          className="cursor-pointer text-left"
                        >
                          <span className={`block text-[13px] font-semibold ${previewChannel === id ? "text-accent-strong" : "text-ink"}`}>
                            {label}
                          </span>
                          <span className="block text-[11px] text-muted">{hint}</span>
                        </button>
                      </td>
                      {[channel.customer_receipt, storeOn].map((on, index) => (
                        <td key={index} className="py-2.5 text-center">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            aria-label={`${label} ${index === 0 ? "customer receipt" : "store copy"}`}
                            onClick={() => setCopy(index === 0 ? !on : null, index === 1 ? !on : null)}
                            className={`inline-grid size-5.5 cursor-pointer place-items-center rounded-md border transition ${
                              on
                                ? index === 0
                                  ? "border-accent bg-accent text-accent-ink"
                                  : "border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500"
                                : "border-line bg-surface text-transparent hover:border-muted"
                            }`}
                          >
                            <Check size={13} strokeWidth={3} />
                          </button>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Panel 2: Per-Channel Paper Width & Template Matrix (Image 3 Reference) */}
          <div className="rounded-xl border border-line bg-surface-muted/25 p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink">Paper width &amp; template</h3>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  Pick the default roll size and template style, then override POS, Online Store, Kiosk, or Packing Slip only if those printers differ. Default is currently{" "}
                  <strong className="text-ink">{state.default_paper_width_mm}mm</strong>.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-grid size-3.5 place-items-center rounded bg-accent text-accent-ink">
                    <Check size={9} strokeWidth={3} />
                  </span>
                  Default / Inherit
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-grid size-3.5 place-items-center rounded bg-sky-600 text-white dark:bg-sky-500">
                    <Check size={9} strokeWidth={3} />
                  </span>
                  Channel Override
                </span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="w-full min-w-[660px] text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/40 text-[10.5px] font-bold uppercase tracking-wider text-muted">
                    <th className="px-4 py-2.5">Channel</th>
                    <th className="px-3 py-2.5">Template Style</th>
                    <th className="w-[78px] px-2 py-2.5 text-center">Default</th>
                    <th className="w-[74px] px-2 py-2.5 text-center">56mm</th>
                    <th className="w-[74px] px-2 py-2.5 text-center">80mm</th>
                    <th className="w-[78px] px-2 py-2.5 text-center">112mm</th>
                    <th className="w-[82px] px-2 py-2.5 text-center">A4 PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {/* Row 1: Default */}
                  <tr className="transition hover:bg-surface-muted/20">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                          <Printer size={15} />
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink">Default</div>
                          <div className="text-[11px] text-muted">
                            Used for previews and channels set to Default
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        aria-label="Default template style"
                        value={state.default_template_style}
                        onChange={(e) =>
                          setState((s) => ({
                            ...s,
                            default_template_style: normalizeTemplateStyle(e.target.value),
                          }))
                        }
                        className="h-8.5 w-full min-w-[150px] cursor-pointer rounded-xl border border-line bg-bg px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
                      >
                        <option value="standard_gst">Standard GST</option>
                        <option value="compact">Compact</option>
                        <option value="detailed_b2b">Detailed B2B</option>
                        <option value="lean_packing_slip">Lean Packing Slip</option>
                      </select>
                    </td>
                    {/* DEFAULT cell muted/disabled on Default row */}
                    <td className="px-2 py-3 text-center">
                      <span
                        aria-disabled="true"
                        title="Default row sets the fallback size"
                        className="inline-grid size-7 cursor-not-allowed place-items-center rounded-lg border border-line bg-surface-muted/60 opacity-45"
                      />
                    </td>
                    {([56, 80, 112] as const).map((mm) => {
                      const active = state.default_paper_width_mm === mm;
                      return (
                        <td key={mm} className="px-2 py-3 text-center">
                          <button
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-label={`Default paper width ${mm}mm`}
                            onClick={() =>
                              setState((s) => ({
                                ...s,
                                default_paper_width_mm: mm,
                                activeTemplateTab: mm === 56 ? "56mm" : mm === 112 ? "112mm" : "80mm",
                              }))
                            }
                            className={`inline-grid size-7 cursor-pointer place-items-center rounded-lg border transition ${
                              active
                                ? "border-accent bg-accent text-accent-ink shadow-2xs"
                                : "border-line bg-surface text-transparent hover:border-accent/50"
                            }`}
                          >
                            <Check size={14} strokeWidth={3} />
                          </button>
                        </td>
                      );
                    })}
                    {/* A4 PDF disabled on Default row */}
                    <td className="px-2 py-3 text-center">
                      <span
                        aria-disabled="true"
                        title="A4 PDF is enabled on Online Store"
                        className="inline-grid size-7 cursor-not-allowed place-items-center rounded-lg border border-line bg-surface-muted/60 opacity-45"
                      />
                    </td>
                  </tr>

                  {/* Rows 2–5: POS, Online Store, Kiosk, Packing Slip */}
                  {(
                    [
                      {
                        key: "pos" as const,
                        label: "POS",
                        subtitle: "Counter and register thermal printers",
                        icon: Monitor,
                        tileTone: "sky" as const,
                        allowA4: false,
                        widthVal: normalizeChannelPaperWidth(state.channels.pos.paper_width, false),
                        styleVal: normalizeChannelTemplateStyle(state.channels.pos.template_style),
                        onWidth: (w: ChannelPaperWidth) => patchChannel({ paper_width: w }, "pos"),
                        onStyle: (st: ChannelTemplateStyle) => patchChannel({ template_style: st }, "pos"),
                        onFocusRow: () => {
                          setPreviewChannel("pos");
                          setPreviewCopy("customer");
                        },
                      },
                      {
                        key: "online" as const,
                        label: "Online Store",
                        subtitle: "Customer parcel invoices and online receipts",
                        icon: Globe,
                        tileTone: "violet" as const,
                        allowA4: true,
                        widthVal: normalizeChannelPaperWidth(state.channels.online.paper_width, true),
                        styleVal: normalizeChannelTemplateStyle(state.channels.online.template_style),
                        onWidth: (w: ChannelPaperWidth) => patchChannel({ paper_width: w }, "online"),
                        onStyle: (st: ChannelTemplateStyle) => patchChannel({ template_style: st }, "online"),
                        onFocusRow: () => {
                          setPreviewChannel("online");
                          setPreviewCopy("customer");
                        },
                      },
                      {
                        key: "kiosk" as const,
                        label: "Kiosk",
                        subtitle: "Self-service kiosk customer receipts",
                        icon: Tablet,
                        tileTone: "violet" as const,
                        allowA4: false,
                        widthVal: normalizeChannelPaperWidth(state.channels.kiosk.paper_width, false),
                        styleVal: normalizeChannelTemplateStyle(state.channels.kiosk.template_style),
                        onWidth: (w: ChannelPaperWidth) => patchChannel({ paper_width: w }, "kiosk"),
                        onStyle: (st: ChannelTemplateStyle) => patchChannel({ template_style: st }, "kiosk"),
                        onFocusRow: () => {
                          setPreviewChannel("kiosk");
                          setPreviewCopy("customer");
                        },
                      },
                      {
                        key: "packing_slip" as const,
                        label: "Packing Slip",
                        subtitle: "Store copy and warehouse dispatch slips",
                        icon: Package,
                        tileTone: "sky" as const,
                        allowA4: false,
                        widthVal: normalizeChannelPaperWidth(state.channels.packing_slip?.paper_width, false),
                        styleVal: normalizeChannelTemplateStyle(state.channels.packing_slip?.template_style),
                        onWidth: (w: ChannelPaperWidth) =>
                          patchPackingSlipChannel({ paper_width: w === "a4" ? "default" : w }),
                        onStyle: (st: ChannelTemplateStyle) =>
                          patchPackingSlipChannel({ template_style: st }),
                        onFocusRow: () => {
                          setPreviewCopy("counter");
                        },
                      },
                    ] as const
                  ).map((row) => {
                    const RowIcon = row.icon;
                    const isRowActive =
                      (row.key === "packing_slip" && previewCopy === "counter") ||
                      (row.key !== "packing_slip" &&
                        previewCopy === "customer" &&
                        previewChannel === row.key);
                    return (
                      <tr
                        key={row.key}
                        className={`transition ${
                          isRowActive ? "bg-accent-soft/20" : "hover:bg-surface-muted/20"
                        }`}
                      >
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={row.onFocusRow}
                            className="flex cursor-pointer items-center gap-3 text-left"
                          >
                            <span
                              className={`grid size-8 shrink-0 place-items-center rounded-lg ${
                                row.tileTone === "sky"
                                  ? "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300"
                                  : "bg-accent-soft text-accent"
                              }`}
                            >
                              <RowIcon size={15} />
                            </span>
                            <div className="min-w-0">
                              <div
                                className={`text-[13px] font-semibold ${
                                  isRowActive ? "text-accent-strong" : "text-ink"
                                }`}
                              >
                                {row.label}
                              </div>
                              <div className="text-[11px] text-muted">{row.subtitle}</div>
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <select
                            aria-label={`${row.label} template style`}
                            value={row.styleVal}
                            onChange={(e) =>
                              row.onStyle(normalizeChannelTemplateStyle(e.target.value))
                            }
                            className="h-8.5 w-full min-w-[150px] cursor-pointer rounded-xl border border-line bg-bg px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
                          >
                            <option value="default">
                              Default ({TEMPLATE_STYLE_LABELS[state.default_template_style]})
                            </option>
                            <option value="standard_gst">Standard GST</option>
                            <option value="compact">Compact</option>
                            <option value="detailed_b2b">Detailed B2B</option>
                            <option value="lean_packing_slip">Lean Packing Slip</option>
                          </select>
                        </td>
                        {(
                          [
                            { id: "default" as const, label: "Default", enabled: true },
                            { id: "56mm" as const, label: "56mm", enabled: true },
                            { id: "80mm" as const, label: "80mm", enabled: true },
                            { id: "112mm" as const, label: "112mm", enabled: true },
                            { id: "a4" as const, label: "A4 PDF", enabled: row.allowA4 },
                          ] as const
                        ).map((col) => {
                          if (!col.enabled) {
                            return (
                              <td key={col.id} className="px-2 py-3 text-center">
                                <span
                                  aria-disabled="true"
                                  title="Not applicable for this thermal channel"
                                  className="inline-grid size-7 cursor-not-allowed place-items-center rounded-lg border border-line bg-surface-muted/60 opacity-45"
                                />
                              </td>
                            );
                          }
                          const selected = row.widthVal === col.id;
                          const isInherit = col.id === "default";
                          return (
                            <td key={col.id} className="px-2 py-3 text-center">
                              <button
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                aria-label={`${row.label} paper width ${col.label}`}
                                onClick={() => {
                                  row.onWidth(col.id);
                                  row.onFocusRow();
                                }}
                                className={`inline-grid size-7 cursor-pointer place-items-center rounded-lg border transition ${
                                  selected
                                    ? isInherit
                                      ? "border-accent bg-accent text-accent-ink shadow-2xs"
                                      : "border-sky-600 bg-sky-600 text-white shadow-2xs dark:border-sky-500 dark:bg-sky-500"
                                    : "border-line bg-surface text-transparent hover:border-sky-400"
                                }`}
                              >
                                <Check size={14} strokeWidth={3} />
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Thermal Hardware Defaults: Feed Lines (0-6) & Codepage */}
            <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block text-[11.5px] font-semibold text-ink">
                Feed lines before cut (0–6)
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={6}
                    value={state.feedLines}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(6, Math.round(Number(e.target.value) || 0)));
                      setState((s) => ({ ...s, feedLines: n }));
                    }}
                    className="num h-9 w-24 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  />
                  <span className="text-[11px] font-normal text-muted">
                    Blank lines fed before cutter activates
                  </span>
                </div>
              </label>

              <label className="block text-[11.5px] font-semibold text-ink">
                ESC/POS Character Codepage
                <select
                  value={state.codepage}
                  onChange={(e) => setState((s) => ({ ...s, codepage: e.target.value }))}
                  className="mt-1 h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="PC437">PC437 (Standard US / ASCII)</option>
                  <option value="PC850">PC850 (Multilingual Latin-1)</option>
                  <option value="PC858">PC858 (Euro / Currency)</option>
                  <option value="WPC1252">WPC1252 (Windows Latin-1)</option>
                  <option value="UTF-8">UTF-8 (Unicode Thermal)</option>
                </select>
              </label>

              <div className="flex flex-col justify-end text-[11.5px] text-muted sm:col-span-2 lg:col-span-1 lg:items-end">
                <span>
                  {hardwarePrinters.length} hardware printer{hardwarePrinters.length === 1 ? "" : "s"} saved on this location.
                </span>
                <Link href={printersHref} className="mt-0.5 font-semibold text-accent-strong hover:underline">
                  Manage Hardware in Printers &rarr;
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 3: RECEIPT STUDIO TOOLBAR
         ===================================================================== */}
      <div
        id="receipt-studio-anchor"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xs"
      >
        <div className="flex flex-wrap items-center gap-3">
          {/* Slip Selector Pills */}
          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            <button
              type="button"
              onClick={() => setPreviewCopy("customer")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition ${
                previewCopy === "customer"
                  ? "bg-accent-btn text-accent-ink shadow-2xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <Receipt size={13} />
              Customer receipt
            </button>
            <button
              type="button"
              onClick={() => setPreviewCopy("counter")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition ${
                previewCopy === "counter"
                  ? "bg-sky-600 text-white shadow-2xs"
                  : "text-muted hover:text-ink"
              }`}
            >
              <Ticket size={13} />
              Store copy / SDS
            </button>
          </div>

          <span className="hidden h-5 w-px bg-line sm:inline-block" />

          {/* Step Tabs */}
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStudioTab("content")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition ${
                studioTab === "content"
                  ? "bg-accent-soft text-accent-strong"
                  : "text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <span className="inline-grid size-4.5 place-items-center rounded-md bg-surface text-[10.5px] font-bold">
                1
              </span>
              Content
            </button>
            <button
              type="button"
              onClick={() => setStudioTab("layout")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold transition ${
                studioTab === "layout"
                  ? "bg-accent-soft text-accent-strong"
                  : "text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <span className="inline-grid size-4.5 place-items-center rounded-md bg-surface text-[10.5px] font-bold">
                2
              </span>
              Block layout
              <span className="rounded-full bg-surface px-1.5 py-0.2 text-[10.5px] text-muted">
                {layoutBlocks.length}
              </span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void triggerTestPrint("receipt")}
          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted"
        >
          <Play size={12} className="text-muted" />
          Print sample receipt
        </button>
      </div>

      {/* =====================================================================
          SECTION 3: RECEIPT STUDIO + LIVE THERMAL PREVIEW
         ===================================================================== */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(400px,560px)]">
        {/* Left Column: Content / Block Layout */}
        <div className="space-y-5">
          {studioTab === "content" ? (
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                    <FileText size={16} />
                  </span>
                  <div>
                    <h2 className="text-[14.5px] font-semibold text-ink">1 &nbsp;Receipt content</h2>
                    <p className="text-[12px] text-muted">
                      Store logo, branding, statutory IDs, UPI QR, and header or footer lines on the receipt.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStudioTab("layout")}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface-muted/60 px-2.5 text-[11.5px] font-semibold text-ink hover:bg-surface-muted"
                >
                  Block layout ({layoutBlocks.length}) &rarr;
                </button>
              </div>

              {/* Store Logo Upload / Sync & Thermal Logo Mode Card */}
              <div className="mt-5 space-y-3.5 rounded-xl border border-line bg-surface-muted/25 p-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3.5">
                    <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface">
                      {sanitizeSafeLogoUrl(state.storeLogoUrl) ? (
                        <img
                          src={sanitizeSafeLogoUrl(state.storeLogoUrl)}
                          alt="Receipt logo preview"
                          className="h-full w-full object-contain p-1"
                        />
                      ) : (
                        <ImageIcon size={20} className="text-muted" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold text-ink">Receipt Store Logo</h3>
                      <p className="text-[11.5px] text-muted">
                        PNG/JPG/WebP recommended for sharp thermal bitmap printing.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleLogoUpload(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                    >
                      <Upload size={13} />
                      {uploadingLogo ? "Uploading..." : "Upload Logo"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const safeProfileLogo = sanitizeSafeLogoUrl(storeProfileLogoUrl);
                        if (!safeProfileLogo) {
                          showToast("No logo uploaded in Store Profile yet.", "warning");
                          return;
                        }
                        setState((s) => ({ ...s, storeLogoUrl: safeProfileLogo }));
                        showToast("Synced logo from Store Profile.", "ok");
                      }}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/30 bg-accent-soft px-3 text-[12px] font-semibold text-accent-strong transition hover:opacity-90"
                    >
                      <RefreshCw size={12} />
                      Sync from Store Profile
                    </button>
                    {state.storeLogoUrl ? (
                      <button
                        type="button"
                        onClick={() => setState((s) => ({ ...s, storeLogoUrl: "" }))}
                        title="Remove receipt logo"
                        className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Show Logo toggle + Thermal Logo Mode selector side by side */}
                <div className="grid gap-3 border-t border-line pt-3.5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2">
                    <div>
                      <span className="block text-[12px] font-semibold text-ink">Show Logo</span>
                      <span className="block text-[10.5px] text-muted">Print logo at top of bill</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isBlockEnabled("store_logo") && state.thermal_logo_mode !== "off"}
                      aria-label="Show logo on receipt"
                      onClick={() => {
                        const currentlyShown = isBlockEnabled("store_logo") && state.thermal_logo_mode !== "off";
                        updateBlock("store_logo", { enabled: !currentlyShown });
                        if (!currentlyShown && state.thermal_logo_mode === "off") {
                          setState((s) => ({ ...s, thermal_logo_mode: "esc_star_24" }));
                        }
                      }}
                      className={`relative h-5.5 w-10 shrink-0 cursor-pointer rounded-full transition ${
                        isBlockEnabled("store_logo") && state.thermal_logo_mode !== "off"
                          ? "bg-accent"
                          : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 size-4.5 rounded-full bg-white shadow transition ${
                          isBlockEnabled("store_logo") && state.thermal_logo_mode !== "off" ? "left-5" : "left-0.5"
                        }`}
                      />
                    </button>
                  </div>

                  <label className="block text-[11.5px] font-semibold text-ink">
                    Thermal Logo Mode
                    <select
                      aria-label="Thermal Logo Mode"
                      value={state.thermal_logo_mode}
                      onChange={(e) =>
                        setState((s) => ({
                          ...s,
                          thermal_logo_mode: normalizeThermalLogoMode(e.target.value),
                        }))
                      }
                      className="mt-1 h-9 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                    >
                      <option value="esc_star_24">ESC * 24-dot (Recommended — TVS / Epson / Rongta)</option>
                      <option value="gs_v_0_compact">Compact Raster (GS v 0)</option>
                      <option value="nv_logo">Printer Stored NV Logo (Fastest)</option>
                      <option value="off">Text Header Only (Off)</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* Store Header & Statutory Fields */}
              <div className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
                <label className="block text-[12px] font-semibold text-ink">
                  Printed Store / Trade Name
                  <input
                    value={state.headerStoreName ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerStoreName: e.target.value }))}
                    placeholder={tenantBrandName || "Leave blank to use tenant brand name"}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  Store Tagline / Subtitle
                  <input
                    value={state.headerTagline ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerTagline: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                  Store Branch Address
                  <input
                    value={state.headerAddress ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerAddress: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  Customer Care Phone
                  <input
                    value={state.headerPhone ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerPhone: e.target.value }))}
                    className="num mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  Invoice Header Title
                  <input
                    value={state.invoiceTitle ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, invoiceTitle: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  GSTIN Number
                  <input
                    value={state.headerGstin ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerGstin: e.target.value }))}
                    className="num mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal uppercase text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  FSSAI / Food License No.
                  <input
                    value={state.headerFssai ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerFssai: e.target.value }))}
                    className="num mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  UPI VPA ID (for Dynamic QR on Bill)
                  <input
                    value={state.upiVpa ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, upiVpa: e.target.value }))}
                    placeholder="merchant@upi"
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink">
                  Drug License No. (Pharmacy Optional)
                  <input
                    value={state.headerDrugLic ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, headerDrugLic: e.target.value }))}
                    placeholder="e.g. DL-20B/21B"
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                  Return / Exchange Policy Note
                  <input
                    value={state.returnPolicyText ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, returnPolicyText: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                  Thank You Footer Message
                  <input
                    value={state.footerThankYou ?? ""}
                    onChange={(e) => setState((s) => ({ ...s, footerThankYou: e.target.value }))}
                    className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-strong">
                    <Settings2 size={16} />
                  </span>
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-ink">
                      2 &nbsp;{editingStoreCopy ? "Store copy layout" : "Receipt layout"} ({layoutBlocks.length})
                    </h3>
                    <p className="text-[12px] text-muted">
                      Reorder blocks with arrows, toggle visibility, or expand any row to adjust alignment, size, and weight.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStudioTab("content")}
                    className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-muted hover:text-ink"
                  >
                    &larr; Content
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setState((s) => ({
                        ...s,
                        [editingStoreCopy ? "store_blocks" : "blocks"]: layoutBlocks.map((b) => ({ ...b, enabled: true })),
                      }))
                    }
                    className="cursor-pointer rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-ink hover:bg-surface-muted"
                  >
                    Enable All
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {layoutBlocks.map((block, index) => {
                  const isExpanded = expandedBlockId === block.id;
                  return (
                    <div
                      key={block.id}
                      className={`rounded-xl border transition ${
                        block.enabled
                          ? isExpanded
                            ? "border-accent/40 bg-surface shadow-2xs"
                            : "border-line bg-surface hover:border-muted/50"
                          : "border-line/60 bg-surface-muted/40 opacity-65"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="num w-4 text-center text-[11px] font-medium text-faint">
                            {index + 1}
                          </span>
                          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft/70 text-[11px] font-bold text-accent-strong">
                            T
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h4 className="truncate text-[13px] font-semibold text-ink">{block.title}</h4>
                              <span className="rounded bg-surface-muted px-1.5 py-0.2 text-[10px] font-medium capitalize text-muted">
                                {block.align}
                              </span>
                              <span className="rounded bg-surface-muted px-1.5 py-0.2 text-[10px] font-medium text-muted">
                                {block.fontSize === "L" ? "Large" : block.fontSize === "M" ? "Medium" : "Small"}
                              </span>
                              {block.bold ? (
                                <span className="rounded bg-accent-soft px-1.5 py-0.2 text-[10px] font-semibold text-accent-strong">
                                  Bold
                                </span>
                              ) : null}
                            </div>
                            <p className="truncate text-[11px] text-muted">{block.subtitle}</p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveBlock(index, -1)}
                            aria-label={`Move ${block.title} up`}
                            title="Move up"
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            disabled={index === layoutBlocks.length - 1}
                            onClick={() => moveBlock(index, 1)}
                            aria-label={`Move ${block.title} down`}
                            title="Move down"
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedBlockId(isExpanded ? null : block.id)}
                            aria-label={`Configure ${block.title} style`}
                            title="Alignment, size & style"
                            className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-lg transition ${
                              isExpanded
                                ? "bg-accent-soft text-accent-strong"
                                : "text-muted hover:bg-surface-muted hover:text-ink"
                            }`}
                          >
                            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          </button>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={block.enabled}
                            aria-label={`Toggle ${block.title}`}
                            onClick={() => updateBlock(block.id, { enabled: !block.enabled })}
                            className={`relative ml-1 h-5.5 w-10 shrink-0 cursor-pointer rounded-full transition ${
                              block.enabled ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                            }`}
                          >
                            <span
                              className={`absolute top-0.5 size-4.5 rounded-full bg-white shadow transition ${
                                block.enabled ? "left-5" : "left-0.5"
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="flex flex-wrap items-center gap-4 border-t border-line bg-surface-muted/30 px-4 py-2.5 text-[11px]">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold uppercase tracking-wider text-muted">Align</span>
                            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5">
                              {(["left", "center", "right"] as const).map((al) => (
                                <button
                                  key={al}
                                  type="button"
                                  onClick={() => updateBlock(block.id, { align: al })}
                                  className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold capitalize transition ${
                                    block.align === al
                                      ? "bg-accent-soft text-accent-strong"
                                      : "text-muted hover:text-ink"
                                  }`}
                                >
                                  {al}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-semibold uppercase tracking-wider text-muted">Size</span>
                            <div className="inline-flex rounded-lg border border-line bg-surface p-0.5">
                              {(
                                [
                                  { id: "S", label: "Small" },
                                  { id: "M", label: "Normal" },
                                  { id: "L", label: "Large" },
                                ] as const
                              ).map((sz) => (
                                <button
                                  key={sz.id}
                                  type="button"
                                  onClick={() => updateBlock(block.id, { fontSize: sz.id })}
                                  className={`cursor-pointer rounded-md px-2 py-0.5 font-semibold transition ${
                                    block.fontSize === sz.id
                                      ? "bg-accent-soft text-accent-strong"
                                      : "text-muted hover:text-ink"
                                  }`}
                                >
                                  {sz.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-semibold uppercase tracking-wider text-muted">Weight</span>
                            <button
                              type="button"
                              onClick={() => updateBlock(block.id, { bold: !block.bold })}
                              className={`cursor-pointer rounded-lg border px-2.5 py-0.5 font-semibold transition ${
                                block.bold
                                  ? "border-accent/40 bg-accent-soft text-accent-strong"
                                  : "border-line bg-surface text-muted hover:text-ink"
                              }`}
                            >
                              {block.bold ? "Bold" : "Regular"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Right Column: Sticky Live Preview */}
        <div className="xl:sticky xl:top-6 xl:h-fit">
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent-strong">
                  <Eye size={14} />
                </span>
                <h3 className="text-[13.5px] font-semibold text-ink">Live preview</h3>
                <span className="size-2 rounded-full bg-emerald-500" />
              </div>

              <div className="flex items-center gap-1.5">
                <div className="inline-flex items-center rounded-lg border border-line bg-surface-muted/50 px-1 py-0.5 text-[11px] font-semibold text-ink">
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.max(80, z - 10))}
                    aria-label="Zoom out preview"
                    className="grid size-6 cursor-pointer place-items-center rounded text-muted hover:bg-surface hover:text-ink"
                  >
                    <Minus size={11} />
                  </button>
                  <span className="num px-1.5">{previewZoom}%</span>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.min(125, z + 10))}
                    aria-label="Zoom in preview"
                    className="grid size-6 cursor-pointer place-items-center rounded text-muted hover:bg-surface hover:text-ink"
                  >
                    <Plus size={11} />
                  </button>
                </div>
                {previewMode === "server" ? (
                  <button
                    type="button"
                    onClick={() => void fetchServerPreview()}
                    disabled={loadingServerPreview}
                    title="Sync server HTML"
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-muted hover:text-ink"
                  >
                    <RefreshCw size={12} className={loadingServerPreview ? "animate-spin" : ""} />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="space-y-2.5 border-b border-line bg-surface-muted/20 px-4 py-3">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Preview order data source"
                  value={selectedPreviewOrderId}
                  onChange={(e) => setSelectedPreviewOrderId(e.target.value)}
                  className="h-8.5 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="sample">Sample order (demo data)</option>
                  {previewOrders.map((ord) => (
                    <option key={ord.id} value={ord.id}>
                      {ord.number}
                      {ord.token ? ` · #${ord.token}` : ""} · ₹{(ord.total_paise / 100).toFixed(2)}
                    </option>
                  ))}
                </select>
                <span className="shrink-0 rounded-md border border-line bg-surface px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted">
                  {selectedPreviewOrderId === "sample" ? "SAMPLE" : "LIVE"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-muted">Show duplicate copy banner</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showDuplicateBanner}
                  onClick={() => setShowDuplicateBanner((v) => !v)}
                  className={`relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition ${
                    showDuplicateBanner ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition ${
                      showDuplicateBanner ? "left-4.5" : "left-0.5"
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                <div className="inline-flex items-center gap-1">
                  {(
                    [
                      ["pos", "POS"],
                      ["kiosk", "Kiosk"],
                      ["online", "Online"],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewChannel(id)}
                      className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                        previewChannel === id
                          ? "bg-accent-btn text-accent-ink"
                          : "border border-line bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPreviewMode("visual")}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      previewMode === "visual"
                        ? "bg-ink text-surface"
                        : "border border-line bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    Canvas
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode("shared")}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      previewMode === "shared"
                        ? "bg-ink text-surface"
                        : "border border-line bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    WYSIWYG
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewMode("server");
                      void fetchServerPreview();
                    }}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                      previewMode === "server"
                        ? "bg-ink text-surface"
                        : "border border-line bg-surface text-muted hover:text-ink"
                    }`}
                  >
                    Server
                  </button>
                </div>
              </div>
            </div>

            {/* Simulated Thermal Roll Container */}
            <div className="border-b border-line bg-surface-muted/30 px-4 py-1.5 flex items-center justify-between text-[11px]">
              <span className="font-medium text-muted">
                {editingStoreCopy ? "Packing Slip / Store Copy" : `${channelLabel} Receipt`}
              </span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] text-accent-strong">
                  {effectiveWidthLabel}
                </span>
                <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10px] text-muted">
                  {TEMPLATE_STYLE_LABELS[effectiveTemplateStyle]}
                </span>
              </span>
            </div>
            <div className="overflow-x-auto bg-slate-100/90 p-4 dark:bg-slate-900/60">
              <div
                style={{
                  transform: `scale(${previewZoom / 100})`,
                  transformOrigin: "top center",
                }}
              >
                <div
                  className="mx-auto mb-0 h-2 max-w-full rounded-full bg-slate-900 shadow-xs transition-all"
                  style={{ width: `${Math.min(effectivePreviewWidthPx, 460)}px` }}
                />
                {showDuplicateBanner ? (
                  <div
                    className="mx-auto border-x border-slate-200 bg-amber-100 py-1 text-center font-mono text-[10.5px] font-bold tracking-widest text-amber-900 transition-all"
                    style={{ width: `${effectivePreviewWidthPx}px` }}
                  >
                    *** DUPLICATE COPY ***
                  </div>
                ) : null}

                {previewMode === "shared" ? (
                  <div
                    className="mx-auto overflow-x-auto rounded-b bg-white p-3 text-slate-900 shadow-md transition-all"
                    style={{ width: `${effectivePreviewWidthPx}px` }}
                    dangerouslySetInnerHTML={{ __html: sanitizeReceiptHtml(buildSharedReceiptHtml()) }}
                  />
                ) : previewMode === "server" ? (
                  <div>
                    {serverWarnings.length > 0 ? (
                      <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                        <strong>Template Warnings:</strong>
                        <ul className="list-disc pl-4">
                          {serverWarnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {loadingServerPreview ? (
                      <div className="p-8 text-center text-xs text-slate-500">Compiling server template...</div>
                    ) : serverHtml ? (
                      <div
                        className="mx-auto overflow-x-auto bg-white p-4 font-mono text-xs text-slate-900 shadow-md transition-all"
                        style={{ width: `${effectivePreviewWidthPx}px` }}
                        dangerouslySetInnerHTML={{ __html: sanitizeReceiptHtml(serverHtml) }}
                      />
                    ) : (
                      <div className="p-8 text-center text-xs text-slate-500">
                        Click Refresh to preview live output compiled by backend driver.
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className="mx-auto bg-white p-5 font-mono text-slate-900 shadow-md transition-all"
                    style={{ width: `${effectivePreviewWidthPx}px` }}
                  >
                    {layoutBlocks.map((block) => renderCanvasBlock(block))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* =====================================================================
          SECTION 4: CHANNEL RULES & LIFECYCLE PRINTS
         ===================================================================== */}
      <section className="space-y-6 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent text-accent-ink">
              <QrCode size={20} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">{channelLabel} receipt rules</h2>
              <p className="text-[12px] text-muted">
                Channel-specific auto-print, QR validation, drawer kick, and lifecycle rules.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ["pos", "POS"],
                ["kiosk", "Kiosk"],
                ["online", "Online"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPreviewChannel(id)}
                className={`cursor-pointer rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  previewChannel === id
                    ? "bg-accent-btn text-accent-ink"
                    : "border border-line bg-surface text-ink hover:bg-surface-muted"
                }`}
              >
                {label}
              </button>
            ))}
            <Button type="button" variant="primary" size="sm" disabled={saving} onClick={() => void saveAllSettings(state)}>
              <Save size={14} />
              <span>{saving ? "Saving..." : "Save print rules"}</span>
            </Button>
          </div>
        </div>

        {previewCopy === "counter" ? (
          <section className="rounded-2xl border border-line bg-surface-muted/20 p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                <Scissors size={18} />
              </span>
              <div>
                <h3 className="text-[14.5px] font-semibold text-ink">Paper cuts</h3>
                <p className="mt-0.5 text-[12px] text-muted">
                  How the thermal cutter separates the customer receipt and the store copy.
                </p>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between rounded-xl border border-line bg-surface px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300">
                  <Scissors size={16} />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-ink">Cut paper after the customer receipt</span>
                  <span className="block text-[12px] text-muted">Separate the customer bill from the store copy on the roll</span>
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={activeChannel.cut_between !== false}
                onClick={() =>
                  patchChannel({
                    cut_between: activeChannel.cut_between === false,
                    cut_paper: activeChannel.cut_between === false,
                  })
                }
                className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                  activeChannel.cut_between !== false ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                    activeChannel.cut_between !== false ? "left-5" : "left-0.5"
                  }`}
                />
              </button>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              {(
                [
                  ["partial", "Partial every slip", "Half-cut after every slip, including the last one.", true],
                  ["partial_then_full", "Partial between, full at end", "Half-cuts between slips, then a full cut on the last slip.", false],
                  ["full", "Full every slip", "Completely separates the paper after every slip.", false],
                ] as const
              ).map(([id, title, copy, isDefault]) => {
                const selected = (activeChannel.cut_style ?? "partial_then_full") === id;
                const Icon = id === "partial" ? Link2 : id === "full" ? CircleHelp : Scissors;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => patchChannel({ cut_style: id })}
                    className={`relative flex min-h-[126px] cursor-pointer flex-col rounded-xl border p-3.5 text-left transition ${
                      selected
                        ? "border-accent bg-accent-soft/50 ring-1 ring-accent/20"
                        : "border-line bg-surface hover:border-accent/40"
                    }`}
                  >
                    <span
                      className={`grid size-8 place-items-center rounded-lg ${
                        selected ? "bg-accent text-accent-ink" : "bg-surface-muted text-muted"
                      }`}
                    >
                      <Icon size={15} />
                    </span>
                    {isDefault ? (
                      <span className="absolute right-3 top-3 rounded-md bg-accent-soft px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-accent-strong">
                        DEFAULT
                      </span>
                    ) : null}
                    <p className="mt-2.5 text-[13px] font-semibold leading-snug text-ink">{title}</p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{copy}</p>
                    {selected ? (
                      <span className="absolute bottom-3 right-3 grid size-5 place-items-center rounded-full bg-accent text-accent-ink">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-6">
            <div className="rounded-xl border border-line bg-bg/50 p-4 text-[12px] leading-relaxed text-muted">
              {previewChannel === "pos"
                ? "POS prints the customer bill at the counter. Cash drawer kick fires on Cash tender only. Configure POS lifecycle auto-prints below."
                : previewChannel === "kiosk"
                  ? "Kiosk orders are prepaid (2-stage flow). Stage 1 prints the customer QR slip at the Kiosk. Stage 2 prints the counter handover slip when POS staff scan that QR."
                  : "An online order prints a packing slip on the store/warehouse printer when placed. The customer QR prints the handover receipt when scanned."}
            </div>

            <div className="space-y-3.5 rounded-xl border border-line bg-bg/50 p-4">
              <h3 className="border-b border-line pb-2.5 text-xs font-semibold text-ink">Customer receipt</h3>
              {(
                [
                  ["auto_print", "Print as soon as the order is placed"],
                  ["customer_receipt", "Print the customer receipt"],
                  ["print_validation_qr", "Print the validation QR on the customer receipt"],
                  ["print_queue_token", "Print the order token"],
                  ["print_itemized_lines", "Print item lines"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center justify-between gap-3 text-xs font-medium text-ink">
                  <span>{label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={activeChannel[key]}
                    onClick={() => patchChannel({ [key]: !activeChannel[key] })}
                    className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                      activeChannel[key] ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                        activeChannel[key] ? "left-5" : "left-0.5"
                      }`}
                    />
                  </button>
                </label>
              ))}
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[11px] font-semibold text-ink">
                  Printer
                  <select
                    value={activeChannel.customer_printer_id}
                    onChange={(event) => patchChannel({ customer_printer_id: event.target.value })}
                    className="mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">Default / POS Terminal routed</option>
                    {hardwarePrinters.map((printer) => (
                      <option key={printer.id} value={printer.id}>
                        {printer.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[11px] font-semibold text-ink">
                  Copies
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={activeChannel.copies}
                    onChange={(event) => patchChannel({ copies: Math.max(1, Number(event.target.value || 1)) })}
                    className="num mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <label className="block text-[11px] font-semibold text-ink">
                QR size
                <select
                  value={activeChannel.qr_size}
                  onChange={(event) => patchChannel({ qr_size: event.target.value as "S" | "M" | "L" })}
                  className="mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="S">Compact</option>
                  <option value="M">Medium</option>
                  <option value="L">Large</option>
                </select>
              </label>
              <label className="block text-[11px] font-semibold text-ink">
                Instruction under the QR
                <input
                  value={activeChannel.qr_instruction ?? ""}
                  onChange={(event) => patchChannel({ qr_instruction: event.target.value })}
                  className="mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            {/* POS Lifecycle Auto-Prints Card */}
            {previewChannel === "pos" ? (
              <div className="space-y-3.5 rounded-xl border border-line bg-bg/50 p-4">
                <div className="border-b border-line pb-2.5">
                  <h3 className="text-xs font-semibold text-ink">POS Lifecycle Auto-Prints</h3>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Automatic thermal slips for returns, end-of-shift reconciliation, and voided bills.
                  </p>
                </div>
                {(
                  [
                    [
                      "auto_print_return",
                      "Auto-print Return / Credit Note slip",
                      "Print a customer credit note whenever an item or bill is returned at POS.",
                      true,
                    ],
                    [
                      "auto_print_shift_z",
                      "Auto-print Shift Close Z-Report",
                      "Print the register Z-Report summary automatically when closing a POS shift.",
                      true,
                    ],
                    [
                      "auto_print_void",
                      "Auto-print Void confirmation slip",
                      "Print an audit slip whenever a completed bill is voided.",
                      false,
                    ],
                  ] as const
                ).map(([key, label, desc, fallbackVal]) => {
                  const checked = activeChannel[key] ?? state[key] ?? fallbackVal;
                  return (
                    <label key={key} className="flex cursor-pointer items-start justify-between gap-3">
                      <span>
                        <span className="block text-xs font-medium text-ink">{label}</span>
                        <span className="block text-[11px] text-muted">{desc}</span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        onClick={() => patchChannel({ [key]: !checked }, "pos")}
                        className={`relative mt-0.5 h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                          checked ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                            checked ? "left-5" : "left-0.5"
                          }`}
                        />
                      </button>
                    </label>
                  );
                })}
              </div>
            ) : null}

            <div className="space-y-3.5 rounded-xl border border-line bg-bg/50 p-4">
              <h3 className="border-b border-line pb-2.5 text-xs font-semibold text-ink">Store receipt</h3>
              {(
                [
                  ["auto_counter_on_order", "Print the store copy immediately with the order"],
                  ["validation_receipt_on_scan", "Print the store handover copy when the QR is scanned"],
                  ["single_use_qr", "Reject a QR that was already used"],
                  ["verify_paid_on_scan", "Check that the order is paid before handover"],
                  ["print_serving_checklist", "Print a tick against each item on the store copy"],
                  ["open_drawer", "Open the cash drawer on Cash tender"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center justify-between gap-3 text-xs font-medium text-ink">
                  <span>{label}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={activeChannel[key]}
                    onClick={() => patchChannel({ [key]: !activeChannel[key] })}
                    className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${
                      activeChannel[key] ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition ${
                        activeChannel[key] ? "left-5" : "left-0.5"
                      }`}
                    />
                  </button>
                </label>
              ))}
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[11px] font-semibold text-ink">
                  Store printer
                  <select
                    value={activeChannel.counter_printer_id}
                    onChange={(event) => patchChannel({ counter_printer_id: event.target.value })}
                    className="mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">Default / Warehouse routed</option>
                    {hardwarePrinters.map((printer) => (
                      <option key={printer.id} value={printer.id}>
                        {printer.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-[11px] font-semibold text-ink">
                  Store copies
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={activeChannel.counter_copies}
                    onChange={(event) => patchChannel({ counter_copies: Math.max(1, Number(event.target.value || 1)) })}
                    className="num mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <label className="block text-[11px] font-semibold text-ink">
                Stamp on the store copy
                <input
                  value={activeChannel.counter_stamp ?? ""}
                  onChange={(event) => patchChannel({ counter_stamp: event.target.value })}
                  className="mt-1 h-8.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:col-span-6 lg:self-start">
            <div className="rounded-xl border border-line bg-white p-4 font-mono text-[10.5px] leading-relaxed text-slate-900">
              <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-1.5 font-sans text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                <span>{channelLabel} customer</span>
                <span>{activeChannel.customer_receipt ? "Prints" : "Off"}</span>
              </div>
              <div className="text-center">
                {state.thermal_logo_mode !== "off" && sanitizeSafeLogoUrl(state.storeLogoUrl) ? (
                  <img
                    src={sanitizeSafeLogoUrl(state.storeLogoUrl)}
                    alt=""
                    className="mx-auto mb-1 max-h-8 max-w-[96px] object-contain"
                  />
                ) : null}
                <p className="text-xs font-bold">{displayBrandName}</p>
                <p className="text-[9.5px] text-slate-500">{channelLabel}</p>
              </div>
              {activeChannel.print_queue_token ? (
                <div className="my-2 border border-slate-900 bg-slate-900 py-1.5 text-center text-white">
                  <div className="text-[9px] uppercase tracking-widest">Order token</div>
                  <div className="text-lg font-bold">#{previewOrderToken}</div>
                </div>
              ) : null}
              {activeChannel.print_itemized_lines ? (
                <div className="my-2 space-y-1 border-b border-dashed border-slate-300 pb-2 text-[10px]">
                  {activeCanvasItems.map((item) => (
                    <div key={item.id} className="flex justify-between gap-2">
                      <span className="truncate">
                        {item.qty} × {item.name}
                      </span>
                      <span>{formatInrPaise(item.selling_price_paise)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex justify-between text-xs font-bold">
                <span>Total</span>
                <span>{formatInrPaise(previewTotalPaise)}</span>
              </div>
              {activeChannel.print_validation_qr ? (
                <div className="mt-3 flex flex-col items-center border-t border-dashed border-slate-300 pt-2.5 text-center">
                  <div className="flex h-24 w-24 items-center justify-center rounded border-2 border-slate-900 bg-slate-50">
                    <QrCode className="h-16 w-16 text-slate-900" />
                  </div>
                  <p className="mt-1 text-[9.5px] text-slate-600">{activeChannel.qr_instruction}</p>
                </div>
              ) : null}
            </div>

            <div className="rounded-xl border border-line bg-white p-4 font-mono text-[10.5px] leading-relaxed text-slate-900">
              <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-1.5 font-sans text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                <span>{channelLabel} store copy</span>
                <span>{activeChannel.auto_counter_on_order || activeChannel.validation_receipt_on_scan ? "Prints" : "Off"}</span>
              </div>
              <div className="text-center">
                <p className="text-xs font-bold">{displayBrandName}</p>
                <p className="text-[9.5px] text-slate-500">
                  {activeChannel.auto_counter_on_order ? "With the order" : "On QR scan"}
                </p>
              </div>
              {activeChannel.counter_stamp ? (
                <div className="my-2 border border-slate-900 px-2 py-1 text-center text-[9.5px] font-semibold uppercase">
                  {activeChannel.counter_stamp}
                </div>
              ) : null}
              <div className="my-2 space-y-1 border-b border-dashed border-slate-300 pb-2 text-[10px]">
                {activeCanvasItems.map((item) => (
                  <div key={item.id} className="flex justify-between gap-2">
                    <span className="truncate">
                      {activeChannel.print_serving_checklist ? "[✓] " : ""}
                      {item.qty} × {item.name}
                    </span>
                    <span>{formatInrPaise(item.selling_price_paise)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-xs font-bold">
                <span>Total</span>
                <span>{formatInrPaise(previewTotalPaise)}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Floating Sticky Bottom Save Bar */}
      <div className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 px-4 py-3 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-2xs">
            <Printer size={17} />
          </span>
          <div>
            <p className="text-[13.5px] font-semibold text-ink">Receipt &amp; printing</p>
            <p className="flex items-center gap-1.5 text-[11.5px] text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 size={12} />
              <span>{saving ? "Saving settings..." : "Ready to save changes"}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-1 text-[11.5px] text-muted sm:inline-flex">
            <kbd className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
              ⌘S
            </kbd>
            <span>to save</span>
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveAllSettings(state)}
            className="inline-flex h-9.5 cursor-pointer items-center gap-2 rounded-xl bg-accent-btn px-4 text-[13px] font-semibold text-accent-ink shadow-sm transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save size={14} />
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </div>

      {/* Pair Print Agent Modal */}
      {showPairModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-[420px] rounded-3xl border border-line bg-surface p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-ink">Pair print agent</h3>
                <p className="mt-1 text-[12px] leading-relaxed text-muted">
                  Start the print agent on this computer, fetch a code, then authorize it. Silent printing uses that link.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPairModal(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink"
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <ol className="mt-4 space-y-2 text-[12px] text-muted">
              <li className="flex gap-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-strong">
                  1
                </span>
                Run the print agent on this computer.
              </li>
              <li className="flex gap-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-strong">
                  2
                </span>
                Fetch a 4-digit code. It stays valid for 5 minutes.
              </li>
              <li className="flex gap-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-strong">
                  3
                </span>
                Authorize the code to finish pairing.
              </li>
            </ol>

            {deviceToken ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                <div className="min-w-0">
                  <p className="text-[12px] font-semibold text-emerald-800 dark:text-emerald-300">This browser is paired</p>
                  <p className="truncate font-mono text-[11px] text-emerald-700 dark:text-emerald-400">{deviceToken}</p>
                </div>
                <button
                  type="button"
                  onClick={unpairAgent}
                  className="shrink-0 cursor-pointer rounded-lg border border-rose-200 bg-surface px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50"
                >
                  Unpair
                </button>
              </div>
            ) : null}

            <label className="mt-4 block text-[12px] font-semibold text-ink">
              Pairing code
              <div className="mt-1.5 flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={pairCodeInput}
                  onChange={(e) => setPairCodeInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="4892"
                  className="h-11 flex-1 rounded-xl border border-line bg-bg px-3 text-center font-mono text-lg font-semibold tracking-[0.3em] text-ink outline-none focus:border-accent"
                />
                <button
                  type="button"
                  onClick={() => void fetchCodeFromAgent()}
                  className="h-11 shrink-0 cursor-pointer rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-surface-muted"
                >
                  Fetch code
                </button>
              </div>
            </label>

            {pairingStatus ? (
              <div
                className={`mt-3 rounded-xl border px-3 py-2 text-[12px] ${
                  localAuthFallbackCmd
                    ? "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200"
                    : "border-accent/20 bg-accent-soft text-accent-strong"
                }`}
              >
                <div className="flex items-start gap-2">
                  {localAuthFallbackCmd ? (
                    <AlertTriangle size={14} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                  ) : null}
                  <span>{pairingStatus}</span>
                </div>
              </div>
            ) : null}

            {localAuthFallbackCmd ? (
              <div className="mt-3 rounded-xl border border-line bg-bg p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                    <Terminal size={12} className="text-accent" />
                    Run on the Print Agent PC
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator !== "undefined" && navigator.clipboard) {
                        void navigator.clipboard.writeText(localAuthFallbackCmd);
                      }
                      setCopiedFallbackCmd(true);
                      showToast("CLI command copied.", "ok");
                      setTimeout(() => setCopiedFallbackCmd(false), 2000);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                  >
                    {copiedFallbackCmd ? (
                      <>
                        <Check size={11} className="text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy size={11} className="text-muted" />
                        Copy CLI
                      </>
                    )}
                  </button>
                </div>
                <code className="block overflow-x-auto whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-2 font-mono text-[10.5px] text-ink">
                  {localAuthFallbackCmd}
                </code>
              </div>
            ) : null}

            <div className="mt-4 flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setShowPairModal(false)}
                className="h-9 cursor-pointer rounded-xl px-3 text-[12px] font-semibold text-muted hover:bg-surface-muted hover:text-ink"
              >
                Close
              </button>
              <button
                type="button"
                disabled={pairCodeInput.length !== 4}
                onClick={() => void submitPairCode()}
                className="h-9 cursor-pointer rounded-xl bg-accent-btn px-3.5 text-[12px] font-semibold text-accent-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                Authorize
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

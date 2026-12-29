"use client";

import { AppShell, ErrorView, initObservability, setObservabilityContext, useBrandConfig, type NavGroup } from "@selfx/ui";
import { claimOrderAnnouncement, useToast } from "../../components/pos-toast";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Award,
  BadgeCheck,
  BadgePercent,
  BarChart3,
  Barcode,
  Bell,
  BookOpen,
  Bot,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock,
  CloudOff,
  Cpu,
  CreditCard,
  DollarSign,
  ExternalLink,
  Eye,
  FileBarChart,
  FileCode,
  FileSpreadsheet,
  FileText,
  Filter,
  Flame,
  FolderTree,
  Gift,
  GitBranch,
  Globe,
  Grid2x2,
  HardDrive,
  HelpCircle,
  History,
  Image as ImageIcon,
  Languages,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  List,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Monitor,
  MonitorSmartphone,
  Package,
  PackageCheck,
  PackagePlus,
  PanelLeft,
  PieChart,
  Plug,
  Plus,
  Power,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Ruler,
  Scale,
  Search,
  Send,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Star,
  Store,
  Tablet,
  Tags,
  TicketPercent,
  Trash2,
  TrendingUp,
  Truck,
  Upload,
  UserCog,
  UserPlus,
  Users,
  UserX,
  Wallet,
  Wand2,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  SIDEBAR_LAYOUT_UPDATED_EVENT,
  applySidebarLayout,
  featureKeyForHref,
  normalizeClientSidebarLayout,
  type SidebarLayoutConfig,
} from "@/lib/sidebar-layout";
import { useRealtimeSse, type RealtimeEventMessage } from "../lib/use-realtime-sse";
import { useSmartPoll } from "../lib/use-smart-poll";
import { TenantAiAssistantWidget } from "./ai-assistant-widget";

const groups: NavGroup[] = [
  {
    label: "Main",
    items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }],
  },
  {
    label: "Sales",
    items: [
      {
        href: "/orders",
        label: "Orders",
        icon: ShoppingBag,
        children: [
          { href: "/orders", label: "All Orders", icon: List },
          { href: "/store-display", label: "Store Display", icon: Monitor, target: "_blank" },
          { href: "/returns", label: "Returns", icon: RotateCcw },
        ],
      },
      {
        href: "/pos-terminals",
        label: "POS",
        icon: ShoppingCart,
        children: [
          { href: "/pos", label: "Open Register", icon: ShoppingCart },
          { href: "/pos-terminals", label: "Terminals", icon: MonitorSmartphone },
          { href: "/pos/offline-sales", label: "Offline Sales", icon: CloudOff },
        ],
      },
      {
        href: "/online-store",
        label: "Online Store",
        icon: Globe,
        children: [
          { href: "/store", label: "Visit Store", icon: Store, target: "_blank" },
          { href: "/online-store/settings", label: "Settings", icon: SlidersHorizontal },
          { href: "/online-store/help-faqs", label: "FAQs", icon: HelpCircle },
          { href: "/online-store/delivery-slots", label: "Delivery Slots", icon: Clock },
          { href: "/online-store/delivery-map", label: "Delivery Map", icon: MapPin },
          { href: "/driver-app", label: "Driver App", icon: Smartphone, target: "_blank" },
          { href: "/online-store/collections", label: "Collections", icon: LayoutGrid },
          { href: "/online-store/banners", label: "Banners", icon: ImageIcon },
          { href: "/online-store/coupons", label: "Coupons", icon: TicketPercent },
          { href: "/online-store/promotions", label: "Promotions", icon: BadgePercent },
          { href: "/online-store/gift-cards", label: "Gift Cards", icon: Gift },
          { href: "/online-store/reviews", label: "Reviews", icon: Star },
          { href: "/online-store/shipping", label: "Shipping", icon: PackageCheck },
          { href: "/online-store/subscribers", label: "Subscribers", icon: Mail },
        ],
      },
      {
        href: "/fleet",
        label: "Fleet",
        icon: Truck,
      },
    ],
  },
  {
    label: "Catalog",
    items: [
      {
        href: "/products",
        label: "Products",
        icon: Boxes,
        children: [
          { href: "/products/overview", label: "Overview", icon: LayoutDashboard },
          { href: "/products/create", label: "Add Product", icon: Plus },
          { href: "/products", label: "All Products", icon: List },
          { href: "/products/opening", label: "Opening Stock", icon: PackagePlus },
          { href: "/products/catalog", label: "Shared Catalog", icon: BookOpen },
          { href: "/products/categories", label: "Categories", icon: FolderTree },
          { href: "/products/subcategories", label: "Subcategories", icon: GitBranch },
          { href: "/products/brands", label: "Brands", icon: Tags },
          { href: "/products/size-guides", label: "Size Guides", icon: Ruler },
          { href: "/products/units", label: "Units", icon: Scale },
          { href: "/popular-items", label: "Popular Items", icon: Flame },
          { href: "/time-slots", label: "Time Slots", icon: Clock },
          { href: "/products/labels", label: "Barcode Labels", icon: Barcode },
          { href: "/products/import", label: "Import", icon: Upload },
          { href: "/ai-upload", label: "AI Upload", icon: Bot },
          { href: "/ai-bulk-actions", label: "AI Bulk", icon: Wand2 },
        ],
      },
      {
        href: "/inventory",
        label: "Inventory",
        icon: Warehouse,
        children: [
          { href: "/inventory/dashboard", label: "Dashboard", icon: LayoutDashboard },
          { href: "/inventory/warehouses", label: "Warehouses", icon: Warehouse },
          { href: "/inventory/items", label: "Inventory Items", icon: Package },
          { href: "/stock", label: "Stock", icon: Layers },
          { href: "/inventory/transfers", label: "Stock Transfers", icon: ArrowLeftRight },
          { href: "/inventory/movements", label: "Stock Movements", icon: History },
          { href: "/inventory/counts", label: "Cycle Counts", icon: ClipboardCheck },
          { href: "/inventory/bins", label: "Bins", icon: Grid2x2 },
          { href: "/inventory/expiry", label: "Expiry Tracking", icon: CalendarClock },
          { href: "/inventory/reports", label: "Inventory Reports", icon: FileBarChart },
          { href: "/inventory/purchase-orders", label: "Purchase Orders", icon: FileSpreadsheet },
          { href: "/inventory/damages", label: "Damages", icon: AlertTriangle },
          { href: "/inventory/suppliers", label: "Suppliers", icon: Truck },
        ],
      },
    ],
  },
  {
    label: "Growth",
    items: [
      {
        href: "/customers",
        label: "Customers",
        icon: Users,
        children: [
          { href: "/customers", label: "All Customers", icon: Users },
          { href: "/customers/deletion-requests", label: "Deletion Requests", icon: UserX },
          { href: "/customers?action=create", label: "Add Customer", icon: UserPlus },
          { href: "/customers?action=import", label: "Import", icon: Upload },
          { href: "/customer-portal", label: "Customer Portal", icon: Globe, target: "_blank" },
        ],
      },
      {
        href: "/loyalty",
        label: "Loyalty",
        icon: Award,
        children: [
          { href: "/loyalty", label: "Overview", icon: BarChart3 },
          { href: "/loyalty/members", label: "Members", icon: Users },
          { href: "/loyalty/ledger", label: "Points Ledger", icon: History },
          { href: "/loyalty/rules", label: "Program Rules", icon: SlidersHorizontal },
        ],
      },
      {
        href: "/marketing",
        label: "Marketing",
        icon: Megaphone,
        children: [
          { href: "/marketing", label: "Overview", icon: LayoutDashboard },
          { href: "/marketing/campaigns", label: "Campaigns", icon: Send },
          { href: "/marketing/push", label: "Push Notifications", icon: Bell },
          { href: "/marketing/segments", label: "Segments", icon: Filter },
          { href: "/marketing/sms-templates", label: "SMS", icon: MessageSquare },
          { href: "/marketing/whatsapp-templates", label: "WhatsApp", icon: MessageCircle },
          { href: "/marketing/email-templates", label: "Email", icon: Mail },
          { href: "/marketing/reports", label: "Analytics", icon: BarChart3 },
          { href: "/marketing/settings", label: "Settings", icon: SlidersHorizontal },
        ],
      },
      {
        href: "/franchises",
        label: "Franchise",
        icon: Building2,
        children: [
          { href: "/franchises", label: "All Franchises", icon: Building2 },
          { href: "/franchise-portal", label: "Franchise Portal", icon: Globe, target: "_blank" },
        ],
      },
    ],
  },
  {
    label: "Team",
    items: [
      {
        href: "/branches",
        label: "Team",
        icon: UserCog,
        children: [
          { href: "/branches", label: "Branches", icon: MapPin },
          { href: "/staff", label: "Staff", icon: Users },
          { href: "/staff/roles", label: "Permissions", icon: ShieldCheck },
        ],
      },
      {
        href: "/hrm/company",
        label: "HRM",
        icon: Briefcase,
        children: [
          { href: "/hrm/company", label: "Company", icon: Building2 },
          { href: "/hrm/departments", label: "Departments", icon: FolderTree },
          { href: "/hrm/designations", label: "Designations", icon: BadgeCheck },
          { href: "/hrm/office-shift", label: "Office Shift", icon: Clock },
          { href: "/hrm/employees", label: "Employees", icon: Users },
          { href: "/hrm/attendance", label: "Attendance", icon: CalendarCheck },
          { href: "/hrm/leave-request", label: "Leave Request", icon: CalendarOff },
          { href: "/hrm/holidays", label: "Holidays", icon: Calendar },
          { href: "/hrm/payroll", label: "Payroll", icon: Wallet },
          { href: "/hrm/contracts", label: "Contracts", icon: FileText },
          { href: "/hrm/staff-qr", label: "Staff Check-In QR", icon: QrCode },
        ],
      },
      {
        href: "/attendance",
        label: "Self Attendance",
        icon: Clock,
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        href: "/printers",
        label: "Devices",
        icon: Cpu,
        children: [
          { href: "/printers", label: "Printers", icon: Printer },
          { href: "/printer-setup", label: "Printer Setup", icon: SlidersHorizontal },
          { href: "/kiosks", label: "Kiosks", icon: Tablet },
          { href: "/qr-builder", label: "QR Builder", icon: QrCode },
          { href: "/apps", label: "Apps", icon: Smartphone },
          { href: "/hardware-store", label: "Hardware", icon: HardDrive },
        ],
      },
      {
        href: "/reports",
        label: "Reports",
        icon: BarChart3,
        children: [
          { href: "/reports/ai", label: "AI Reports", icon: Bot },
          { href: "/reports/payments/purchases", label: "Purchase Payments", icon: CreditCard },
          { href: "/reports/payments/sales", label: "Sales Payments", icon: CreditCard },
          { href: "/reports/payments/sales-return", label: "Sales Return Payments", icon: RotateCcw },
          { href: "/reports/payments/purchases-return", label: "Purchase Return Payments", icon: RotateCcw },
          { href: "/reports/cash-flow", label: "Cash Flow", icon: TrendingUp },
          { href: "/reports/attendance", label: "Attendance Summary", icon: CalendarCheck },
          { href: "/reports/profit-loss", label: "Profit and Loss", icon: FileBarChart },
          { href: "/reports/profit/category", label: "Profit by Category", icon: PieChart },
          { href: "/reports/profit/product", label: "Profit by Product", icon: PieChart },
          { href: "/reports/profit/unit", label: "Profit by Unit", icon: PieChart },
          { href: "/reports/stock", label: "Stock", icon: Package },
          { href: "/reports/products", label: "Products", icon: Boxes },
          { href: "/reports/expiry", label: "Expiry", icon: CalendarClock },
          { href: "/reports/pos-sales", label: "POS Sales", icon: ShoppingCart },
          { href: "/reports/sales", label: "Sales", icon: FileBarChart },
          { href: "/reports/gst", label: "GST Export", icon: FileCode },
          { href: "/reports/settings", label: "Report Settings", icon: SlidersHorizontal },
        ],
      },
      {
        href: "/settings",
        label: "Settings",
        icon: Settings,
        children: [
          { href: "/settings/hours", label: "Store Hours", icon: Calendar },
          { href: "/settings", label: "General", icon: SlidersHorizontal },
          { href: "/settings/navigation", label: "Navigation", icon: PanelLeft },
          { href: "/settings/localization", label: "Localization", icon: Languages },
          { href: "/settings/gateways", label: "Payments", icon: CreditCard },
          { href: "/settings/whitelabel", label: "Custom Domain", icon: Globe },
          { href: "/settings/activity", label: "Activity Log", icon: Activity },
          { href: "/integrations", label: "Integrations", icon: Plug },
          { href: "/billing", label: "Billing", icon: DollarSign },
        ],
      },
      {
        href: "/support",
        label: "Support",
        icon: LifeBuoy,
      },
    ],
  },
];

interface ConsoleNotice {
  id: string;
  channel: string;
  template: string;
  status: string;
  reference_id?: string | null;
  detail: string;
  title?: string | null;
  body?: string | null;
  category?: string | null;
  action_url?: string | null;
  read_at?: string | null;
  created_at: string;
}

interface ConsoleNoticeSummary {
  total: number;
  unread_count?: number;
  sent: number;
  not_configured: number;
  failed: number;
  channels: {
    sms: number;
    whatsapp: number;
    email: number;
    system: number;
  };
}

const ACTIVE_ONLINE_ORDER_STATUSES = new Set([
  "placed",
  "accepted",
  "packing",
  "partner_assigned",
  "ready",
  "ready_for_pickup",
  "out_for_delivery",
  "arrived",
]);

function getXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatTemplateLabel(template: string): string {
  const map: Record<string, string> = {
    "order.placed": "Online Order Placed",
    "order.created": "Online Order Placed",
    "order.confirmed": "Order Confirmed",
    "order.accepted": "Order Accepted",
    "order.dispatched": "Order Out for Delivery",
    "order.delivered": "Order Delivered",
    "order.cancelled": "Order Cancelled",
    "customer.otp": "Customer Phone OTP",
    "report.scheduled": "Daily Scheduled Report",
    "po.created": "Purchase Order Created",
    "po.updated": "Purchase Order Updated",
    "po.confirmed": "Purchase Order Confirmed",
    "po.dispatched": "Purchase Order Dispatched",
    "po.delivered": "Purchase Order Delivered",
    "po.grn_accepted": "GRN Accepted",
    "quotation.requested": "Quotation Requested",
    "quotation.submitted": "Quotation Submitted",
    "quotation.accepted": "Quotation Accepted",
    "quotation.rejected": "Quotation Rejected",
    "transfer.created": "Inter-Branch Transfer",
    "transfer.dispatched": "Transfer Dispatched",
    "transfer.received": "Transfer Received",
    "transfer.updated": "Inter-Branch Transfer",
    "damage.reported": "Damage / Return Reported",
    "damage.updated": "Damage Claim Updated",
    "return.requested": "Customer Return Requested",
    "fleet.alert": "Delivery Fleet Alert",
    "delivery.alert": "Delivery Alert",
    "delivery.assigned": "Delivery Assigned",
  };
  if (map[template]) return map[template];
  if (!template) return "System Alert";
  return template
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function resolveNotificationMeta(row: ConsoleNotice, isSupplier: boolean) {
  const ch = (row.channel || "system").toLowerCase();
  const tpl = (row.template || "").toLowerCase();
  const cat = (row.category || "").toLowerCase();
  const orderMatch = row.detail?.match(/ON-\d{4,8}/)?.[0] ?? null;
  const poMatch = row.detail?.match(/PO-\d{3,10}/)?.[0] ?? null;
  const rawActionUrl =
    typeof row.action_url === "string" && row.action_url.startsWith("/") ? row.action_url : null;

  const isOrder =
    cat === "orders" || cat === "order" || tpl.startsWith("order.") || Boolean(orderMatch);
  const isQuotation = cat === "quotations" || cat === "quotation" || tpl.includes("quotation") || tpl.includes("rfq");
  const isPo =
    isQuotation ||
    cat === "purchase" ||
    cat === "purchase_orders" ||
    cat === "po" ||
    cat === "procurement" ||
    cat === "supplier" ||
    tpl.startsWith("po.") ||
    tpl.includes("purchase") ||
    tpl.includes("grn") ||
    Boolean(poMatch);
  const isTransfer = cat === "transfers" || cat === "transfer" || tpl.includes("transfer");
  const isDamageOrReturn =
    cat === "damages" ||
    cat === "damage" ||
    cat === "returns" ||
    cat === "return" ||
    tpl.includes("damage") ||
    tpl.includes("return") ||
    tpl.includes("rma");
  const isDelivery =
    cat === "delivery" ||
    cat === "fleet" ||
    tpl.includes("delivery") ||
    tpl.includes("fleet") ||
    tpl.includes("driver") ||
    tpl.includes("dispatch");

  let categoryLabel = "System";
  let categoryBadgeClass = "border-line bg-surface-muted text-muted";
  let iconStyle = "border-line bg-accent-soft text-accent";
  let Icon = Bell;
  let fallbackUrl: string | null = null;
  let linkLabel = "Open";

  if (isPo) {
    categoryLabel = isQuotation ? "Quotations" : "Supplier POs";
    categoryBadgeClass = "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300";
    iconStyle = "border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300";
    Icon = isQuotation ? Send : FileSpreadsheet;
    fallbackUrl = isSupplier
      ? isQuotation
        ? "/suppliers/quotations"
        : "/suppliers/orders"
      : "/inventory/purchase-orders";
    linkLabel = poMatch || (isQuotation ? "View Quotations" : "View POs");
  } else if (isTransfer) {
    categoryLabel = "Transfers";
    categoryBadgeClass = "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300";
    iconStyle = "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300";
    Icon = ArrowLeftRight;
    fallbackUrl = isSupplier ? null : "/inventory/transfers";
    linkLabel = "View Transfers";
  } else if (isDamageOrReturn) {
    categoryLabel = "Damages / Returns";
    categoryBadgeClass = "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300";
    iconStyle = "border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300";
    Icon = AlertTriangle;
    fallbackUrl = isSupplier
      ? "/suppliers/orders"
      : tpl.includes("return") || tpl.includes("rma")
        ? "/returns"
        : "/inventory/damages";
    linkLabel = tpl.includes("return") || tpl.includes("rma") ? "View Returns" : "View Damages";
  } else if (isDelivery) {
    categoryLabel = "Delivery";
    categoryBadgeClass = "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300";
    iconStyle = "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300";
    Icon = Truck;
    fallbackUrl = isSupplier ? null : "/fleet";
    linkLabel = "Open Fleet";
  } else if (isOrder) {
    categoryLabel = "Orders";
    categoryBadgeClass = "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300";
    iconStyle = "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300";
    Icon = ShoppingBag;
    fallbackUrl = isSupplier ? null : "/orders";
    linkLabel = orderMatch || "View Orders";
  } else if (ch === "sms") {
    categoryLabel = "SMS";
    categoryBadgeClass = "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300";
    iconStyle = "border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300";
    Icon = Smartphone;
  } else if (ch === "whatsapp") {
    categoryLabel = "WhatsApp";
    categoryBadgeClass = "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300";
    iconStyle = "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300";
    Icon = Send;
  } else if (ch === "email") {
    categoryLabel = "Email";
    categoryBadgeClass = "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300";
    iconStyle = "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300";
    Icon = Mail;
  }

  // Keep supplier clicks inside Supplier Portal if an admin path is accidentally attached
  const safeActionUrl =
    isSupplier && rawActionUrl && !rawActionUrl.startsWith("/suppliers") && !rawActionUrl.startsWith("/settings/account")
      ? fallbackUrl
      : rawActionUrl || fallbackUrl;

  return {
    title: row.title?.trim() || formatTemplateLabel(row.template),
    categoryLabel,
    categoryBadgeClass,
    iconStyle,
    Icon,
    actionUrl: safeActionUrl,
    linkLabel,
  };
}

interface TodaySummaryData {
  sales_paise: number;
  purchases_paise: number;
  returns_paise: number;
  sales_due_paise: number;
  purchase_due_paise: number;
  bills: number;
  profit_paise: number;
  stock_cost_paise: number;
  stock_retail_paise: number;
  payments?: { method: string; amount_paise: number; bills: number }[];
  alerts?: { sku: string; name: string }[];
  today_summary?: {
    date_label: string;
    net_sales_paise: number;
    gross_sales_paise: number;
    discount_paise: number;
    tax_paise: number;
    returns_paise: number;
    bills_count: number;
    items_sold_qty: number;
    in_paise: number;
    out_paise: number;
    purchases_gross_paise: number;
    purchases_bills_count: number;
    purchases_sent_paise: number;
    cogs_paise: number;
    gross_profit_paise: number;
    net_profit_paise: number;
    stock_units_count: number;
    out_of_stock_count: number;
    low_stock_count: number;
    new_customers_today: number;
    on_duty_count: number;
  };
}

function formatInrPaise(paise: number): string {
  const rupees = (paise || 0) / 100;
  return `₹${rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const ROUTE_PERMISSIONS: Record<string, string[]> = {
  "/": ["*"],
  "/orders": ["orders.view", "orders.manage", "orders.delivery", "delivery.dispatch"],
  "/returns": ["pos.returns", "orders.returns", "storefront.manage"],
  "/store-display": ["orders.view", "orders.manage"],
  "/delivery/dashboard": ["delivery.dashboard", "orders.delivery", "delivery.dispatch", "orders.manage"],
  "/delivery/chat": ["delivery.chat", "orders.delivery", "delivery.dispatch", "orders.manage"],
  "/delivery/settings": ["delivery.settings", "orders.delivery", "delivery.dispatch", "storefront.manage"],
  "/delivery": ["orders.delivery", "delivery.dispatch", "orders.manage"],
  "/fleet": ["delivery.dashboard", "delivery.dispatch", "orders.delivery", "orders.manage"],
  "/driver-app": ["orders.delivery", "delivery.driver_app", "delivery.dashboard"],
  "/online-store/help-faqs": ["storefront.manage", "settings.manage"],
  "/online-store/delivery-slots": ["storefront.manage", "catalog.time_slots", "settings.hours"],
  "/online-store/delivery-map": ["delivery.dispatch", "orders.delivery", "storefront.manage"],
  "/online-store/coupons": ["coupons.manage", "storefront.manage"],
  "/online-store/promotions": ["coupons.manage", "storefront.manage", "marketing.manage", "pos.sell"],
  "/online-store/gift-cards": ["storefront.manage", "pos.sell", "coupons.manage", "orders.view"],
  "/online-store/reviews": ["storefront.manage", "catalog.manage", "orders.view", "customers.view"],
  "/online-store": ["storefront.manage", "settings.manage"],
  "/store": ["storefront.manage", "settings.manage", "pos.sell"],
  "/fashion-store": ["fashion.manage", "storefront.manage"],
  "/fashion": ["fashion.manage", "storefront.manage"],
  "/integrations/tryon": ["fashion.manage", "integrations.manage"],
  "/integrations": ["integrations.manage", "settings.manage"],
  "/customers/deletion-requests": ["customers.manage", "customers.delete", "settings.manage"],
  "/customers": ["customers.view", "customers.manage", "customers.edit"],
  "/customer-portal": ["customers.view", "customers.manage", "customers.edit"],
  "/popular-items": ["catalog.manage", "storefront.manage", "catalog.view"],
  "/suppliers": ["purchases.manage", "purchases.view"],
  "/products/overview": ["catalog.view", "catalog.manage", "products.view", "products.create"],
  "/products/create": ["catalog.manage"],
  "/products/categories": ["catalog.manage", "catalog.view"],
  "/products/subcategories": ["catalog.manage", "catalog.view"],
  "/products/brands": ["catalog.manage", "catalog.view"],
  "/products/size-guides": ["catalog.manage", "catalog.view", "fashion.manage"],
  "/products/units": ["catalog.manage", "catalog.view"],
  "/products/import": ["products.import_export", "catalog.manage"],
  "/inventory/dashboard": ["inventory.view", "inventory.adjust", "inventory.manage", "warehouse.manage"],
  "/inventory/warehouses": ["warehouse.manage", "warehouse.bins", "warehouse.putaway", "orders.pick", "inventory.view"],
  "/inventory/items": ["inventory.view", "inventory.adjust", "inventory.manage", "warehouse.manage"],
  "/inventory/transfers": ["inventory.transfer", "inventory.transfers", "inventory.adjust", "inventory.view", "warehouse.manage"],
  "/inventory/movements": ["inventory.view", "inventory.adjust", "warehouse.manage", "reports.view"],
  "/inventory/counts": ["inventory.view", "inventory.adjust", "warehouse.manage"],
  "/inventory/bins": ["warehouse.bins", "warehouse.putaway", "warehouse.manage", "inventory.view"],
  "/inventory/expiry": ["inventory.view", "inventory.adjust", "warehouse.manage"],
  "/inventory/reports": ["reports.view"],
  "/inventory/purchase-orders": ["purchases.manage", "purchases.view", "purchases.receive", "inventory.view"],
  "/inventory/damages": ["purchases.manage", "purchases.view", "inventory.adjust", "warehouse.manage"],
  "/inventory/suppliers": ["purchases.manage", "suppliers.view"],
  "/stock": ["inventory.view", "inventory.adjust", "inventory.manage", "warehouse.manage"],
  "/products/opening": ["inventory.opening_stock", "catalog.manage"],
  "/products/labels": ["catalog.view", "catalog.manage"],
  "/products": ["catalog.view", "catalog.manage", "products.view", "products.create"],
  "/time-slots": ["catalog.time_slots", "catalog.manage"],
  "/ai-upload": ["ai.tools"],
  "/ai-bulk-actions": ["ai.tools"],
  "/inventory": ["inventory.view", "inventory.adjust", "inventory.manage", "warehouse.manage"],
  "/purchases/create": ["purchases.manage"],
  "/purchases/damages": ["purchases.manage", "purchases.view", "inventory.adjust", "warehouse.manage"],
  "/purchases": ["purchases.manage", "purchases.view", "purchases.receive"],
  "/suppliers/dashboard": ["supplier.dashboard", "purchases.view", "purchases.manage"],
  "/suppliers/orders": ["supplier.orders", "purchases.view", "purchases.manage"],
  "/suppliers/quotations": ["supplier.quotations", "purchases.view", "purchases.manage"],
  "/suppliers/new": ["purchases.manage"],
  "/barcode-generator": ["catalog.view", "catalog.manage"],
  "/marketing/push": ["marketing.manage"],
  "/marketing": ["marketing.manage"],
  "/loyalty/members": ["loyalty.manage", "storefront.manage", "marketing.manage"],
  "/loyalty/ledger": ["loyalty.manage", "storefront.manage", "marketing.manage"],
  "/loyalty/rules": ["loyalty.manage", "storefront.manage", "marketing.manage"],
  "/loyalty": ["loyalty.manage", "storefront.manage", "marketing.manage"],
  "/pos/offline-sales": ["pos.offline_sales.view", "pos.offline_sales.manage", "pos.sell", "reports.view"],
  "/pos": ["pos.sell"],
  "/pos-terminals": ["devices.terminals", "settings.manage", "pos.shift"],
  "/activity": ["activity.view", "reports.view", "settings.manage"],
  "/warehouse": ["warehouse.manage", "warehouse.bins", "warehouse.putaway", "orders.pick", "inventory.view"],
  "/kiosks": ["devices.terminals", "kiosk.manage", "settings.manage"],
  "/printers/queue": ["settings.printer", "settings.manage"],
  "/printers": ["settings.printer", "settings.manage"],
  "/printer-setup": ["settings.printer", "settings.manage"],
  "/qr-builder": ["catalog.view", "storefront.manage", "settings.manage", "devices.terminals"],
  "/apps": ["hardware.manage", "devices.terminals", "settings.manage"],
  "/hardware-store": ["hardware.manage", "settings.manage"],
  "/organization/stores": ["settings.view", "settings.manage", "branches.manage"],
  "/organization/locations": ["settings.view", "settings.manage", "branches.manage"],
  "/organization/central-supply": ["settings.view", "settings.manage", "branches.manage", "warehouse.manage"],
  "/organization/warehouses": ["settings.view", "settings.manage", "branches.manage", "warehouse.manage"],
  "/organization/inventory": ["settings.view", "settings.manage", "branches.manage", "warehouse.manage", "inventory.view"],
  "/organization/enrollments": ["settings.view", "settings.manage", "branches.manage", "warehouse.manage"],
  "/organization/indents": ["settings.view", "settings.manage", "branches.manage", "warehouse.manage", "inventory.transfer"],
  "/organization/kiosk": ["settings.view", "settings.manage", "branches.manage"],
  "/organization/banners": ["settings.view", "settings.manage", "storefront.manage"],
  "/organization/team": ["settings.view", "settings.manage", "staff.view", "staff.manage"],
  "/organization/reports": ["reports.view", "settings.view", "settings.manage"],
  "/branches": ["branches.manage", "settings.manage"],
  "/franchises": ["branches.manage", "settings.manage"],
  "/franchise-portal": ["branches.manage", "settings.manage"],
  "/hrm": ["hrm.view", "hrm.manage", "staff.manage"],
  "/staff/roles": ["staff.view", "staff.manage"],
  "/staff": ["staff.view", "staff.manage"],
  "/attendance": ["staff.attendance", "staff.manage", "hrm.view"],
  "/reports/gst": ["reports.view", "reports.export", "reports.sales"],
  "/reports": ["reports.view", "reports.sales", "reports.export"],
  "/notifications": ["*"],
  "/settings/account": ["*"],
  "/settings/hours": ["settings.hours", "settings.manage"],
  "/settings/navigation": ["settings.manage"],
  "/settings/gateways": ["settings.gateways", "settings.manage"],
  "/settings/localization": ["settings.manage", "settings.store", "storefront.manage"],
  "/settings/whitelabel": ["settings.manage"],
  "/settings/activity": ["activity.view", "reports.view", "settings.manage"],
  "/settings": ["settings.manage", "settings.store"],
  "/billing": ["settings.billing", "settings.manage"],
  "/support": ["*"],
};

// Mirrors backend/config/modules_nav.php — ordered longest-prefix-first.
const ROUTE_MODULE_KEYS: Array<[string, string]> = [
  ["/online-store/delivery-map", "delivery"],
  ["/online-store/delivery-slots", "online_store"],
  ["/online-store/help-faqs", "online_store"],
  ["/online-store/collections", "online_store"],
  ["/online-store/banners", "online_store"],
  ["/online-store/coupons", "online_store"],
  ["/online-store/promotions", "online_store"],
  ["/online-store/gift-cards", "online_store"],
  ["/online-store/reviews", "online_store"],
  ["/products/overview", "products"],
  ["/products/opening", "inventory"],
  ["/products/labels", "products"],
  ["/inventory/counts", "inventory"],
  ["/inventory/bins", "inventory"],
  ["/reports/gst", "reports"],
  ["/barcode-generator", "products"],
  ["/time-slots", "products"],
  ["/pos/offline-sales", "pos"],
  ["/pos-terminals", "pos"],
  ["/pos", "pos"],
  ["/printer-setup", "devices"],
  ["/store-display", "devices"],
  ["/printers", "devices"],
  ["/kiosks", "kiosks"],
  ["/qr-builder", "kiosks"],
  ["/hardware-store", "hardware_store"],
  ["/hardware", "devices"],
  ["/online-store", "online_store"],
  ["/popular-items", "online_store"],
  ["/store", "online_store"],
  ["/orders", "orders"],
  ["/returns", "orders"],
  ["/products", "products"],
  ["/inventory/purchase-orders", "purchases"],
  ["/inventory/damages", "purchases"],
  ["/inventory/suppliers", "suppliers"],
  ["/inventory/warehouses", "warehouse"],
  ["/inventory", "inventory"],
  ["/stock", "inventory"],
  ["/warehouse", "warehouse"],
  ["/purchases", "purchases"],
  ["/suppliers", "suppliers"],
  ["/supplier-portal", "suppliers"],
  ["/delivery", "delivery"],
  ["/driver-app", "delivery"],
  ["/fleet", "delivery"],
  ["/customers", "customers"],
  ["/marketing", "marketing"],
  ["/loyalty", "loyalty"],
  ["/organization", "organization"],
  ["/franchises", "franchise"],
  ["/franchise-portal", "franchise"],
  ["/branches", "branches"],
  ["/hrm", "hrm"],
  ["/attendance", "hrm"],
  ["/reports/ai", "ai_assistant"],
  ["/reports", "reports"],
  ["/settings/activity", "activity"],
  ["/activity", "activity"],
  ["/integrations", "integrations"],
  ["/apps", "integrations"],
  ["/ai-upload", "ai_assistant"],
  ["/ai-bulk-actions", "ai_assistant"],
  ["/support", "support"],
];

function moduleKeyForHref(href: string): string | null {
  const clean = href.split("?")[0] || "/";
  for (const [prefix, modKey] of ROUTE_MODULE_KEYS) {
    if (clean === prefix || clean.startsWith(prefix + "/")) {
      return modKey;
    }
  }
  return null;
}

const SORTED_ROUTE_KEYS = Object.keys(ROUTE_PERMISSIONS).sort((a, b) => b.length - a.length);

function canAccessRoute(href: string, perms: string[], isOwner: boolean): boolean {
  if (isOwner || perms.includes("*")) return true;
  const cleanPath = href.split("?")[0];
  const matchedRoute = SORTED_ROUTE_KEYS.find(
    (k) => k !== "/" && (cleanPath === k || cleanPath.startsWith(k + "/")),
  );
  if (!matchedRoute) {
    if (cleanPath === "/") return true;
    return true;
  }
  const required = ROUTE_PERMISSIONS[matchedRoute];
  if (!required || required.includes("*")) return true;
  return required.some((req) => perms.includes(req));
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const brandConfig = useBrandConfig();
  const [brand, setBrand] = useState("Store");
  const [logoUrl, setLogoUrl] = useState<string>("");
  const [darkLogoUrl, setDarkLogoUrl] = useState<string>("");
  const [logoWidthPx, setLogoWidthPx] = useState<number>(40);
  const [showStoreNameWithLogo, setShowStoreNameWithLogo] = useState<boolean>(true);
  const [storeSlug, setStoreSlug] = useState<string | null>(null);

  useEffect(() => {
    initObservability({ app: "console" });
  }, []);

  useEffect(() => {
    setObservabilityContext({ app: "console", route: pathname, tenantSlug: storeSlug });
  }, [pathname, storeSlug]);
  const [user, setUser] = useState<{
    name: string;
    role: string;
    permissions: string[];
    isOwner: boolean;
  }>({
    name: "Staff",
    role: "Staff",
    permissions: [],
    isOwner: true,
  });
  const [viewing, setViewing] = useState<string | null>(null);
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [businessModules, setBusinessModules] = useState<Record<string, boolean>>({});
  const [businessFeatures, setBusinessFeatures] = useState<Record<string, boolean>>({});
  const [sidebarLayout, setSidebarLayout] = useState<SidebarLayoutConfig | null>(null);
  const [sharedCatalogEnabled, setSharedCatalogEnabled] = useState<boolean>(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState<TodaySummaryData | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsList, setNotificationsList] = useState<ConsoleNotice[]>([]);
  const [notificationsSummary, setNotificationsSummary] = useState<ConsoleNoticeSummary | null>(null);
  const [notifChannelFilter, setNotifChannelFilter] = useState<"all" | "system" | "sms" | "whatsapp" | "email">("all");
  const [notifSearch, setNotifSearch] = useState("");
  const [notifClearing, setNotifClearing] = useState(false);
  const [deletingNotifId, setDeletingNotifId] = useState<string | null>(null);
  const [localReadAllAt, setLocalReadAllAt] = useState<number>(0);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const [hasUnseenOrders, setHasUnseenOrders] = useState(false);
  const [supplierBadges, setSupplierBadges] = useState<{ orders: number; quotations: number }>({
    orders: 0,
    quotations: 0,
  });
  const notificationsOpenRef = useRef(false);
  notificationsOpenRef.current = notificationsOpen;

  // Active Branch / Warehouse Switcher State
  const [allStores, setAllStores] = useState<
    { id: string; name: string; code: string; is_default?: boolean; location_role?: string | null }[]
  >([]);
  const [currentStore, setCurrentStore] = useState<{
    id: string;
    name: string;
    code: string;
    location_role?: string | null;
  } | null>(null);
  const [isLocationScoped, setIsLocationScoped] = useState(false);
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const [hoursStatus, setHoursStatus] = useState<{
    open_now: boolean;
    is_open: boolean;
    enforce_weekly_schedule: boolean;
    status_reason?: "open" | "manually_closed" | "outside_hours";
    next_open_label?: string | null;
  } | null>(null);
  const [hoursDropdownOpen, setHoursDropdownOpen] = useState(false);
  const [hoursToggling, setHoursToggling] = useState(false);
  const { showToast } = useToast();
  const [maintenanceInfo, setMaintenanceInfo] = useState<{ active: boolean; message?: string; until?: string } | null>(null);
  const [authState, setAuthState] = useState<"checking" | "authenticated" | "unauthenticated" | "forbidden" | "error">("checking");
  const [authErrorTitle, setAuthErrorTitle] = useState<string | null>(null);
  const [authErrorMessage, setAuthErrorMessage] = useState<string | null>(null);
  const [authRetryTick, setAuthRetryTick] = useState(0);
  const [isOrganization, setIsOrganization] = useState(false);
  const [isFranchisee, setIsFranchisee] = useState(false);
  const [isSupplier, setIsSupplier] = useState(false);
  const [supplierLabel, setSupplierLabel] = useState<string | null>(null);
  const [orgSlug, setOrgSlug] = useState<string | null>(null);
  const [trialBanner, setTrialBanner] = useState<{
    is_trial: boolean;
    is_trial_expired: boolean;
    trial_starts_at: string | null;
    trial_ends_at: string | null;
    trial_days_remaining: number;
    plan_name: string;
    covered_by_org: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        // Only a genuine 401 means "signed out". Transient 429 (rate limit), 5xx, 403, or network
        // blips must NEVER bounce the user to /login (that caused an auto-logout redirect loop).
        let response: Response | null = null;
        const backoffs = [0, 800, 1600, 3200, 5000];
        for (let attempt = 0; attempt < backoffs.length; attempt++) {
          if (backoffs[attempt] > 0) {
            await new Promise((r) => setTimeout(r, backoffs[attempt]));
          }
          if (!active) return;
          try {
            response = await fetch("/api/v1/auth/staff/me", {
              credentials: "include",
              headers: { Accept: "application/json" },
            });
          } catch {
            response = null;
          }
          if (response && (response.ok || response.status === 401 || response.status === 403 || response.status === 503)) {
            break;
          }
        }

        if (!active) return;

        if (!response) {
          // Backend unreachable after retries — fail closed into a clean recovery state instead of exposing empty chrome.
          setAuthErrorMessage(
            `Unable to reach the ${brandConfig.app_name} server. Check your connection and retry to continue your session.`,
          );
          setAuthState("error");
          return;
        }

        if (response.status === 503) {
          const err = (await response.json().catch(() => ({}))) as {
            error?: { message?: string; maintenance_until?: string };
          };
          setMaintenanceInfo({
            active: true,
            message: err.error?.message,
            until: err.error?.maintenance_until,
          });
          setAuthState("authenticated");
          return;
        }

        if (response.status === 401) {
          if (typeof window !== "undefined" && "caches" in window) {
            caches.keys().then((keys) => {
              keys.forEach((k) => {
                if (k !== "selfx-pos-v3") caches.delete(k);
              });
            });
          }
          setAuthState("unauthenticated");
          window.location.replace("/login");
          return;
        }

        if (response.status === 403) {
          const err = (await response.json().catch(() => ({}))) as {
            error?: { code?: string; message?: string };
            message?: string;
          };
          if (err.error?.code === "tenant.suspended") {
            setAuthErrorTitle("Account suspended");
            setAuthErrorMessage(
              err.error?.message ||
                err.message ||
                "This store account is currently suspended. Contact your administrator or support to restore access.",
            );
          } else {
            setAuthErrorTitle("Access restricted");
            setAuthErrorMessage(
              err.error?.message ||
                err.message ||
                "You don't have permission to access this console. Contact your store owner if you need access.",
            );
          }
          setAuthState("forbidden");
          return;
        }

        if (!response.ok) {
          // Persistent 429/5xx: do NOT log out and do NOT fail open with empty permissions.
          setAuthErrorMessage(
            response.status === 429
              ? "Too many requests right now. Wait a moment and retry loading your workspace."
              : `The server returned an unexpected error (HTTP ${response.status}). Your session is preserved — retry below.`,
          );
          setAuthState("error");
          return;
        }

        const body = (await response.json()) as {
          data?: {
            name?: string;
            role?: string | null;
            permissions?: string[];
            is_super_admin?: boolean;
            is_supplier?: boolean;
            supplier_id?: string | null;
            supplier_name?: string | null;
            is_franchisee?: boolean;
            is_location_scoped?: boolean;
            assigned_store_ids?: string[];
            franchise_access_policy?: {
              portal_mandatory?: boolean;
              store_console_enabled?: boolean;
              pos_enabled?: boolean;
              online_store_enabled?: boolean;
            };
            tenant?: {
              slug?: string;
              name?: string;
              kind?: string;
              sidebar_layout?: Partial<SidebarLayoutConfig> | null;
            };
            store?: { id: string; name: string; code: string; slug?: string; location_role?: string | null };
            stores?: { id: string; name: string; code: string; is_default?: boolean; location_role?: string | null }[];
            impersonation?: { tenant_name?: string } | null;
            logo_url?: string | null;
            logo_dark_url?: string | null;
            logo_width_px?: number | null;
            show_store_name_with_logo?: boolean | null;
            business_modules?: Record<string, boolean>;
            business_features?: Record<string, boolean>;
            enabled_features?: Record<string, boolean>;
            sidebar_layout?: Partial<SidebarLayoutConfig> | null;
            shared_catalog_enabled?: boolean;
          };
        };

        const isOrg = body.data?.tenant?.kind === "organization";
        const perms = body.data?.permissions ?? [];
        const rawRole = body.data?.role ?? (isOrg ? "Organization Owner" : "Staff");
        const isOwner = perms.includes("*") || body.data?.is_super_admin === true || rawRole.toLowerCase() === "owner";
        const displayRole =
          rawRole.toLowerCase() === "warehouse_manager" ? "Warehouse Manager" : rawRole;
        const locationScoped = !isOwner && Boolean(body.data?.is_location_scoped);
        const assignedStoreIdSet = new Set(
          Array.isArray(body.data?.assigned_store_ids) ? body.data.assigned_store_ids : [],
        );
        setIsLocationScoped(locationScoped);

        const isSupplierAccount = !isOwner && Boolean(body.data?.is_supplier);
        setIsSupplier(isSupplierAccount);
        setSupplierLabel(body.data?.supplier_name ?? null);
        if (
          isSupplierAccount &&
          typeof window !== "undefined" &&
          !window.location.pathname.startsWith("/suppliers") &&
          !window.location.pathname.startsWith("/settings/account")
        ) {
          window.location.replace("/suppliers/dashboard");
          return;
        }

        if (!isOwner && body.data?.is_franchisee && body.data?.franchise_access_policy?.store_console_enabled === false) {
          window.location.replace("/franchise-portal");
          return;
        }
        setIsFranchisee(!isOwner && Boolean(body.data?.is_franchisee));

        setIsOrganization(isOrg);
        setOrgSlug(body.data?.tenant?.slug ?? null);
        setBrand(body.data?.tenant?.name ?? body.data?.store?.name ?? "Store");
        if (body.data?.logo_url) {
          setLogoUrl(body.data.logo_url);
          try { window.localStorage.setItem("selfx.logo", body.data.logo_url); } catch {}
        }
        if (body.data?.logo_dark_url) {
          setDarkLogoUrl(body.data.logo_dark_url);
          try { window.localStorage.setItem("selfx.logo_dark", body.data.logo_dark_url); } catch {}
        }
        if (typeof body.data?.logo_width_px === "number") {
          setLogoWidthPx(body.data.logo_width_px);
          try { window.localStorage.setItem("selfx.logo_width_px", String(body.data.logo_width_px)); } catch {}
        }
        if (typeof body.data?.show_store_name_with_logo === "boolean") {
          setShowStoreNameWithLogo(body.data.show_store_name_with_logo);
          try { window.localStorage.setItem("selfx.logo_show_name", body.data.show_store_name_with_logo ? "1" : "0"); } catch {}
        }
        setStoreSlug(body.data?.store?.slug ?? body.data?.tenant?.slug ?? null);
        if (body.data?.business_modules && typeof body.data.business_modules === "object") {
          setBusinessModules(body.data.business_modules);
        }
        const rawBusinessFeatures = body.data?.business_features ?? body.data?.enabled_features;
        if (rawBusinessFeatures && typeof rawBusinessFeatures === "object") {
          setBusinessFeatures(rawBusinessFeatures);
        }
        const rawSidebarLayout = body.data?.sidebar_layout ?? body.data?.tenant?.sidebar_layout ?? null;
        if (rawSidebarLayout && typeof rawSidebarLayout === "object") {
          setSidebarLayout(normalizeClientSidebarLayout(rawSidebarLayout));
        } else {
          setSidebarLayout(null);
        }
        setSharedCatalogEnabled(Boolean(body.data?.shared_catalog_enabled));
        setUser({
          name: body.data?.name ?? "Staff",
          role: displayRole,
          permissions: perms,
          isOwner,
        });
        setViewing(body.data?.impersonation?.tenant_name ?? null);
        if ((body.data as { must_enable_two_factor?: boolean } | undefined)?.must_enable_two_factor && !window.location.pathname.includes("/settings/account")) {
          window.location.replace("/settings/account");
          return;
        }
        if (body.data?.store) {
          setCurrentStore({
            id: body.data.store.id,
            name: body.data.store.name,
            code: body.data.store.code,
            location_role: body.data.store.location_role ?? null,
          });
        }
        if (body.data?.stores && body.data.stores.length > 0) {
          const scopedList =
            locationScoped && assignedStoreIdSet.size > 0
              ? body.data.stores.filter((s) => assignedStoreIdSet.has(s.id))
              : body.data.stores;
          setAllStores(scopedList);
        } else if (body.data?.tenant?.kind !== "organization") {
          void fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .then((stBody) => {
              const rawList = Array.isArray(stBody?.data?.stores) ? stBody.data.stores : [];
              if (active && rawList.length > 0) {
                const scopedList =
                  locationScoped && assignedStoreIdSet.size > 0
                    ? rawList.filter((s: { id: string }) => assignedStoreIdSet.has(s.id))
                    : rawList;
                setAllStores(scopedList);
              }
            })
            .catch(() => {});
        }
        void fetch("/api/v1/billing/features", { credentials: "include", headers: { Accept: "application/json" } })
          .then((r) => (r.ok ? r.json() : null))
          .then((flags) => {
            if (active && flags?.data) {
              setFeatures(flags.data);
              if (flags.data.business_modules && typeof flags.data.business_modules === "object") {
                setBusinessModules(flags.data.business_modules);
              }
              const rawFlagsFeatures = flags.data.business_features ?? flags.data.enabled_features;
              if (rawFlagsFeatures && typeof rawFlagsFeatures === "object") {
                setBusinessFeatures(rawFlagsFeatures);
              }
            }
          })
          .catch(() => {});

        if (isOwner || perms.includes("settings.billing") || perms.includes("settings.manage")) {
          void fetch("/api/v1/billing", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .then((bRes) => {
              const sub = bRes?.data?.subscription;
              const ctx = bRes?.data?.billing_context;
              if (active && sub && (sub.is_trial || sub.is_trial_expired)) {
                setTrialBanner({
                  is_trial: Boolean(sub.is_trial),
                  is_trial_expired: Boolean(sub.is_trial_expired),
                  trial_starts_at: sub.trial_starts_at ?? null,
                  trial_ends_at: sub.trial_ends_at ?? null,
                  trial_days_remaining: Number(sub.trial_days_remaining ?? 0),
                  plan_name: sub.plan?.name ?? "Trial Plan",
                  covered_by_org: Boolean(ctx?.covered_by_organization),
                });
              }
            })
            .catch(() => {});
        }

        setAuthErrorMessage(null);
        setAuthState("authenticated");
      } catch (err) {
        if (!active) return;
        // A profile-processing error is NOT a sign-out, and must NOT fail open with default permissions.
        if (process.env.NODE_ENV !== "production") {
          console.error("[Shell] Failed to process staff profile", err);
        }
        setAuthErrorMessage(
          "We could not verify your workspace profile right now. Retry below without losing your session.",
        );
        setAuthState("error");
      }
    })();

    return () => {
      active = false;
    };
  }, [authRetryTick]);

  useEffect(() => {
    const syncStoredLogo = () => {
      try {
        const l = window.localStorage.getItem("selfx.logo") ?? "";
        const d = window.localStorage.getItem("selfx.logo_dark") ?? "";
        const w = Number(window.localStorage.getItem("selfx.logo_width_px") || "40");
        const sn = window.localStorage.getItem("selfx.logo_show_name");
        setLogoUrl(l);
        setDarkLogoUrl(d);
        if (Number.isFinite(w) && w >= 24) setLogoWidthPx(w);
        if (sn !== null) setShowStoreNameWithLogo(sn !== "0");
      } catch {
        // ignore
      }
    };
    syncStoredLogo();
    const onLogoEvt = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === "string") {
        setLogoUrl(detail);
      } else if (detail && typeof detail === "object") {
        if ("logoUrl" in detail) setLogoUrl(detail.logoUrl || "");
        if ("darkLogoUrl" in detail) setDarkLogoUrl(detail.darkLogoUrl || "");
        if ("logoWidthPx" in detail) setLogoWidthPx(Number(detail.logoWidthPx) || 40);
        if ("showStoreNameWithLogo" in detail) setShowStoreNameWithLogo(detail.showStoreNameWithLogo !== false);
      } else {
        syncStoredLogo();
      }
    };
    window.addEventListener("selfx-logo-changed", onLogoEvt);
    window.addEventListener("storage", syncStoredLogo);
    return () => {
      window.removeEventListener("selfx-logo-changed", onLogoEvt);
      window.removeEventListener("storage", syncStoredLogo);
    };
  }, []);

  useEffect(() => {
    const onSidebarLayoutUpdated = (event: Event) => {
      const detail = (event as CustomEvent<Partial<SidebarLayoutConfig> | null | undefined>).detail;
      if (detail && typeof detail === "object") {
        setSidebarLayout(normalizeClientSidebarLayout(detail));
      } else {
        setSidebarLayout(null);
      }
    };
    window.addEventListener(SIDEBAR_LAYOUT_UPDATED_EVENT, onSidebarLayoutUpdated);
    return () => window.removeEventListener(SIDEBAR_LAYOUT_UPDATED_EVENT, onSidebarLayoutUpdated);
  }, []);

  async function handleLogout() {
    try {
      if (typeof window !== "undefined" && "caches" in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys.map((k) => (k !== "selfx-pos-v3" ? caches.delete(k) : null))
        );
      }
      const token = decodeURIComponent(
        document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
      );
      await fetch("/api/v1/auth/staff/logout", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
      });
    } catch {}
    window.location.replace("/login");
  }

  async function handleSwitchBranch(storeId: string) {
    try {
      const token = decodeURIComponent(
        document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
      );
      const res = await fetch("/api/v1/auth/switch-store", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({ store_id: storeId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message || body?.message || "Could not switch store right now.", "error");
        return;
      }
      window.location.reload();
    } catch {
      showToast("Network error while switching store.", "error");
    }
  }

  useEffect(() => {
    if (
      isOrganization ||
      !currentStore?.id ||
      (!user.isOwner &&
        !user.permissions.includes("settings.hours") &&
        !user.permissions.includes("settings.manage"))
    ) {
      return;
    }
    let cancelled = false;
    async function loadHoursStatus() {
      try {
        const res = await fetch(`/api/v1/stores/${currentStore!.id}/hours`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const body = (await res.json()) as {
          data?: {
            open_now?: boolean;
            is_open?: boolean;
            enforce_weekly_schedule?: boolean;
            status_reason?: "open" | "manually_closed" | "outside_hours";
            next_open_label?: string | null;
          };
        };
        if (!cancelled && body.data) {
          setHoursStatus({
            open_now: body.data.open_now ?? true,
            is_open: body.data.is_open ?? true,
            enforce_weekly_schedule: body.data.enforce_weekly_schedule ?? false,
            status_reason: body.data.status_reason,
            next_open_label: body.data.next_open_label ?? null,
          });
        }
      } catch {}
    }
    void loadHoursStatus();

    const onHoursChanged = (ev: Event) => {
      const custom = ev as CustomEvent<{
        open_now?: boolean;
        is_open?: boolean;
        enforce_weekly_schedule?: boolean;
        status_reason?: "open" | "manually_closed" | "outside_hours";
        next_open_label?: string | null;
      }>;
      if (custom.detail) {
        setHoursStatus((prev) => ({
          open_now: custom.detail.open_now ?? prev?.open_now ?? true,
          is_open: custom.detail.is_open ?? prev?.is_open ?? true,
          enforce_weekly_schedule: custom.detail.enforce_weekly_schedule ?? prev?.enforce_weekly_schedule ?? false,
          status_reason: custom.detail.status_reason ?? prev?.status_reason,
          next_open_label: custom.detail.next_open_label ?? prev?.next_open_label ?? null,
        }));
      } else {
        void loadHoursStatus();
      }
    };
    window.addEventListener("selfx-hours-changed", onHoursChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("selfx-hours-changed", onHoursChanged);
    };
  }, [currentStore, isOrganization, user.isOwner, user.permissions]);

  async function handleToggleOrderingStatus(nextOpen: boolean) {
    if (!currentStore?.id || hoursToggling) return;
    setHoursToggling(true);
    try {
      const token = decodeURIComponent(
        document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "",
      );
      const res = await fetch(`/api/v1/stores/${currentStore.id}/ordering-status`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({ is_open: nextOpen }),
      });
      const body = (await res.json()) as {
        data?: {
          open_now?: boolean;
          is_open?: boolean;
          enforce_weekly_schedule?: boolean;
          status_reason?: "open" | "manually_closed" | "outside_hours";
          next_open_label?: string | null;
        };
      };
      if (res.ok && body.data) {
        const updated = {
          open_now: body.data.open_now ?? nextOpen,
          is_open: body.data.is_open ?? nextOpen,
          enforce_weekly_schedule: body.data.enforce_weekly_schedule ?? false,
          status_reason: body.data.status_reason,
          next_open_label: body.data.next_open_label ?? null,
        };
        setHoursStatus(updated);
        window.dispatchEvent(new CustomEvent("selfx-hours-changed", { detail: body.data }));
        showToast(
          updated.open_now
            ? "Storefront & kiosk ordering is now Open"
            : nextOpen
              ? "Opened manually (still outside scheduled shifts)"
              : "Storefront & kiosk ordering is now Closed",
          "ok",
        );
        setHoursDropdownOpen(false);
      } else {
        showToast("Could not update ordering status", "error");
      }
    } catch {
      showToast("Network error updating ordering status", "error");
    } finally {
      setHoursToggling(false);
    }
  }

  async function loadTodaySummary() {
    setSummaryLoading(true);
    try {
      const res = await fetch("/api/v1/reports/dashboard", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: TodaySummaryData };
        if (body.data) setSummaryData(body.data);
      }
    } finally {
      setSummaryLoading(false);
    }
  }

  function openSummaryDrawer() {
    setSummaryOpen(true);
    void loadTodaySummary();
  }

  const loadNotifications = useCallback(async () => {
    setNotificationsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("with_summary", "1");
      if (notifChannelFilter === "system") {
        params.set("category", "system");
      } else if (notifChannelFilter !== "all") {
        params.set("channel", notifChannelFilter);
      }
      if (notifSearch.trim()) params.set("search", notifSearch.trim());
      const res = await fetch(`/api/v1/notifications?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const json = await res.json();
        const data = json.data;
        if (data && typeof data === "object" && "items" in data) {
          setNotificationsList(data.items || []);
          setNotificationsSummary(data.summary || null);
        } else if (Array.isArray(data)) {
          setNotificationsList(data);
        }
      }
    } catch {
      // ignore transient notification load errors
    } finally {
      setNotificationsLoading(false);
    }
  }, [notifChannelFilter, notifSearch]);

  const unreadCount = useMemo(() => {
    if (
      typeof notificationsSummary?.unread_count === "number" &&
      Number.isFinite(notificationsSummary.unread_count)
    ) {
      return Math.max(0, notificationsSummary.unread_count);
    }
    const hasReadAtField = notificationsList.some((n) => "read_at" in n);
    if (hasReadAtField) {
      return notificationsList.filter((n) => !n.read_at).length;
    }
    if (localReadAllAt > 0) {
      return notificationsList.filter((n) => {
        const t = new Date(n.created_at).getTime();
        return Number.isFinite(t) && t > localReadAllAt;
      }).length;
    }
    return 0;
  }, [notificationsSummary?.unread_count, notificationsList, localReadAllAt]);

  const markAllNotificationsRead = useCallback(async () => {
    const nowIso = new Date().toISOString();
    setLocalReadAllAt(Date.now());
    setNotificationsList((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: nowIso })));
    setNotificationsSummary((prev) => (prev ? { ...prev, unread_count: 0 } : prev));
    try {
      await fetch("/api/v1/notifications/read-all", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() },
      });
    } catch {
      // non-fatal
    }
  }, []);

  function openNotificationsDrawer() {
    setNotificationsOpen(true);
    if (unreadCount > 0) {
      void markAllNotificationsRead().then(() => {
        void loadNotifications();
      });
    } else {
      void loadNotifications();
    }
  }

  async function handleNotificationItemClick(row: ConsoleNotice, actionUrl: string | null) {
    if (!row.read_at) {
      const nowIso = new Date().toISOString();
      setNotificationsList((prev) =>
        prev.map((n) => (n.id === row.id ? { ...n, read_at: nowIso } : n)),
      );
      setNotificationsSummary((prev) =>
        prev && typeof prev.unread_count === "number"
          ? { ...prev, unread_count: Math.max(0, prev.unread_count - 1) }
          : prev,
      );
      void fetch(`/api/v1/notifications/${encodeURIComponent(row.id)}/read`, {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() },
      }).catch(() => {});
    }
    if (actionUrl && actionUrl.startsWith("/")) {
      setNotificationsOpen(false);
      router.push(actionUrl);
    }
  }

  async function handleDeleteNotification(id: string) {
    setDeletingNotifId(id);
    try {
      const res = await fetch(`/api/v1/notifications/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() },
      });
      if (res.ok) {
        const target = notificationsList.find((r) => r.id === id);
        setNotificationsList((prev) => prev.filter((r) => r.id !== id));
        setNotificationsSummary((prev) =>
          prev
            ? {
                ...prev,
                total: Math.max(0, prev.total - 1),
                unread_count:
                  typeof prev.unread_count === "number"
                    ? Math.max(0, prev.unread_count - (target && !target.read_at ? 1 : 0))
                    : prev.unread_count,
              }
            : prev,
        );
      }
    } finally {
      setDeletingNotifId(null);
    }
  }

  async function handleClearAllNotifications() {
    setNotifClearing(true);
    try {
      const res = await fetch("/api/v1/notifications/clear", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getXsrfToken() },
      });
      if (res.ok) {
        setNotificationsList([]);
        setLocalReadAllAt(Date.now());
        setNotificationsSummary({
          total: 0,
          unread_count: 0,
          sent: 0,
          not_configured: 0,
          failed: 0,
          channels: { sms: 0, whatsapp: 0, email: 0, system: 0 },
        });
      }
    } finally {
      setNotifClearing(false);
    }
  }

  const loadSupplierBadges = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/v1/supplier-workspace/dashboard", {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });
      if (!res.ok) return;
      const body = (await res.json()) as {
        data?: {
          kpis?: {
            pending_action_count?: number;
            quote_requested?: number;
            accepted_preparing?: number;
            in_transit?: number;
            dispatched?: number;
            quotations_pending?: number;
          };
        };
      };
      const kpis = body.data?.kpis;
      if (!kpis) return;
      const poCount =
        typeof kpis.pending_action_count === "number"
          ? kpis.pending_action_count
          : Number(kpis.quote_requested ?? 0) +
            Number(kpis.accepted_preparing ?? 0) +
            Number(kpis.in_transit ?? kpis.dispatched ?? 0);
      const quotesCount = Number(kpis.quotations_pending ?? 0);
      setSupplierBadges({
        orders: Math.max(0, Math.floor(poCount)),
        quotations: Math.max(0, Math.floor(quotesCount)),
      });
    } catch {
      // ignore transient supplier badge errors
    }
  }, []);

  useEffect(() => {
    if (authState !== "authenticated" || isOrganization) return;
    const timer = window.setTimeout(() => {
      void loadNotifications();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [authState, isOrganization, loadNotifications]);

  useEffect(() => {
    const onNewOrder = () => {
      if (!isOrganization) {
        void loadNotifications();
      }
    };
    window.addEventListener("selfx-new-order", onNewOrder);
    return () => window.removeEventListener("selfx-new-order", onNewOrder);
  }, [isOrganization, loadNotifications]);

  const seenOrderIdsRef = useRef<Set<string>>(new Set());
  const orderPollReadyRef = useRef(false);
  const canPollOrders =
    authState === "authenticated" &&
    !isOrganization &&
    !isSupplier &&
    businessModules.orders !== false &&
    (user.isOwner ||
      user.permissions.includes("orders.view") ||
      user.permissions.includes("orders.manage") ||
      user.permissions.includes("orders.delivery") ||
      user.permissions.includes("delivery.dispatch") ||
      user.permissions.includes("pos.sell"));

  const pollOrdersSummary = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch("/api/v1/orders/poll-summary", {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });
      if (!response.ok) return;
      const payload = (await response.json()) as {
        data?: {
          active_online_count?: number;
          pending_count?: number;
          pending_action_count?: number;
          items?: {
            id: string;
            status: string;
            number?: string;
            channel?: string;
            payment_status?: string;
          }[];
        };
      };
      const rows = payload.data?.items ?? [];
      const activeOnlineCount = rows.filter(
        (row) =>
          row.channel !== "counter" &&
          ACTIVE_ONLINE_ORDER_STATUSES.has((row.status || "").toLowerCase()),
      ).length;
      const resolvedPendingCount =
        typeof payload.data?.pending_action_count === "number"
          ? payload.data.pending_action_count
          : typeof payload.data?.active_online_count === "number"
            ? payload.data.active_online_count
            : typeof payload.data?.pending_count === "number"
              ? payload.data.pending_count
              : activeOnlineCount;
      setPendingOrdersCount(Math.max(0, Math.floor(resolvedPendingCount)));

      const fresh = rows.filter((row) => {
        if (row.channel === "counter") return row.status !== "voided";
        return (
          row.payment_status === "captured" ||
          ["placed", "accepted", "packing", "ready", "ready_for_pickup", "out_for_delivery"].includes(
            row.status,
          )
        );
      });
      const seen = seenOrderIdsRef.current;
      const arrived = fresh.filter((row) => !seen.has(row.id));
      if (!orderPollReadyRef.current) {
        fresh.forEach((row) => claimOrderAnnouncement(`paid:${row.id}`));
      } else if (arrived.length > 0) {
        let played = false;
        let announcedAny = false;
        for (const row of arrived) {
          if (!claimOrderAnnouncement(`paid:${row.id}`)) continue;
          announcedAny = true;
          if (!played) {
            beep();
            played = true;
          }
          showToast(`Order ${row.number ?? "new"} placed.`, "ok", 3000);
        }
        if (announcedAny) {
          setHasUnseenOrders(true);
          window.dispatchEvent(new CustomEvent("selfx-new-order"));
        }
      }
      seen.clear();
      fresh.forEach((row) => seen.add(row.id));
      orderPollReadyRef.current = true;
    },
    [showToast],
  );

  const handleRealtimeEvent = useCallback(
    (event: RealtimeEventMessage) => {
      if (event.topic === "snapshot") {
        const snapUnread = event.data?.unread_count;
        if (typeof snapUnread === "number" && Number.isFinite(snapUnread) && !notificationsOpenRef.current) {
          setNotificationsSummary((prev) =>
            prev
              ? { ...prev, unread_count: Math.max(0, Math.floor(snapUnread)) }
              : {
                  total: Math.max(0, Math.floor(snapUnread)),
                  unread_count: Math.max(0, Math.floor(snapUnread)),
                  sent: 0,
                  not_configured: 0,
                  failed: 0,
                  channels: { sms: 0, whatsapp: 0, email: 0, system: 0 },
                },
          );
        }
        return;
      }

      if (event.topic === "notification.created") {
        if (!notificationsOpenRef.current) {
          setNotificationsSummary((prev) =>
            prev
              ? {
                  ...prev,
                  total: prev.total + 1,
                  unread_count: (prev.unread_count ?? 0) + 1,
                }
              : prev,
          );
        }
        if (!isOrganization) {
          void loadNotifications();
        }
        return;
      }

      if (event.topic === "order.created") {
        if (canPollOrders) {
          const orderId = String(event.data?.order_id ?? event.data?.id ?? "");
          const orderNumber = String(event.data?.number ?? event.data?.order_number ?? "");
          if (!orderId || claimOrderAnnouncement(`paid:${orderId}`)) {
            beep();
            showToast(`Order ${orderNumber || "new"} placed.`, "ok", 3000);
            setHasUnseenOrders(true);
            if (orderId) {
              seenOrderIdsRef.current.add(orderId);
            }
          }
          void pollOrdersSummary();
        }
        if (!isOrganization) {
          void loadNotifications();
        }
        return;
      }

      if (event.topic === "order.updated") {
        if (canPollOrders) {
          void pollOrdersSummary();
        }
        return;
      }

      if (
        event.topic === "po.updated" ||
        event.topic === "quotation.updated" ||
        event.topic === "damage.updated"
      ) {
        if (isSupplier) {
          void loadSupplierBadges();
          void loadNotifications();
        } else if (!isOrganization) {
          void loadNotifications();
        }
      }
    },
    [
      canPollOrders,
      isOrganization,
      isSupplier,
      loadNotifications,
      loadSupplierBadges,
      pollOrdersSummary,
      showToast,
    ],
  );

  const realtimeSse = useRealtimeSse({
    enabled: authState === "authenticated",
    onEvent: handleRealtimeEvent,
  });

  const orderPollIntervalMs = realtimeSse.connected && !realtimeSse.isFallback ? 45_000 : 12_000;

  useSmartPoll(
    async (signal) => {
      await pollOrdersSummary(signal);
    },
    orderPollIntervalMs,
    { enabled: canPollOrders },
  );

  useSmartPoll(
    async (signal) => {
      await loadSupplierBadges(signal);
    },
    realtimeSse.connected && !realtimeSse.isFallback ? 45_000 : 15_000,
    { enabled: authState === "authenticated" && isSupplier },
  );

  async function stopViewing() {
    const token = decodeURIComponent(document.cookie.split("; ").find((row) => row.startsWith("XSRF-TOKEN="))?.slice("XSRF-TOKEN=".length) ?? "");
    const res = await fetch("/api/v1/auth/impersonation/stop", {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
    });
    const body = (await res.json().catch(() => ({}))) as { data?: { redirect_to?: string } };
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    const resolveAdminPath = (path: string) =>
      path.startsWith("/superadmin") && isLocal
        ? `${window.location.protocol}//${window.location.hostname}:3001${path}`
        : path;

    if (body?.data?.redirect_to) {
      window.location.href = resolveAdminPath(body.data.redirect_to);
      return;
    }
    if (isOrganization) {
      window.location.href = resolveAdminPath("/superadmin/organizations");
    } else {
      window.location.href = resolveAdminPath("/superadmin/tenants");
    }
  }

  const visitStoreHref = storeSlug ? `/store/${encodeURIComponent(storeSlug)}` : "/store";
  const fashionQs = new URLSearchParams();
  if (storeSlug) fashionQs.set("store", storeSlug);
  if (currentStore?.id) fashionQs.set("branch_id", currentStore.id);
  const fashionStoreHref = fashionQs.toString() ? `/fashion-store?${fashionQs.toString()}` : "/fashion-store";

  const ts = summaryData?.today_summary;
  const netSalesPaise = ts?.net_sales_paise ?? ((summaryData?.sales_paise ?? 0) - (summaryData?.returns_paise ?? 0));
  const grossSalesPaise = ts?.gross_sales_paise ?? (summaryData?.sales_paise ?? 0);
  const discountPaise = ts?.discount_paise ?? 0;
  const taxPaise = ts?.tax_paise ?? 0;
  const returnsPaise = ts?.returns_paise ?? (summaryData?.returns_paise ?? 0);
  const billsCount = ts?.bills_count ?? (summaryData?.bills ?? 0);
  const itemsSoldQty = ts?.items_sold_qty ?? 0;
  const inPaise = ts?.in_paise ?? netSalesPaise;
  const outPaise = ts?.out_paise ?? 0;
  const totalFlow = Math.max(1, inPaise + outPaise);
  const inPct = inPaise === 0 && outPaise === 0 ? 50 : Math.round((inPaise / totalFlow) * 100);

  const purchasesGross = ts?.purchases_gross_paise ?? (summaryData?.purchases_paise ?? 0);
  const purchasesBills = ts?.purchases_bills_count ?? 0;
  const purchasesSent = ts?.purchases_sent_paise ?? 0;
  const purchaseDue = summaryData?.purchase_due_paise ?? 0;
  const salesDue = summaryData?.sales_due_paise ?? 0;

  const cogsPaise = ts?.cogs_paise ?? 0;
  const grossProfitPaise = ts?.gross_profit_paise ?? netSalesPaise;
  const netProfitPaise = ts?.net_profit_paise ?? netSalesPaise;
  const profitMarginPct = netSalesPaise > 0 ? ((netProfitPaise / netSalesPaise) * 100).toFixed(1) : "0.0";

  const stockCostPaise = summaryData?.stock_cost_paise ?? 0;
  const stockRetailPaise = summaryData?.stock_retail_paise ?? 0;
  const potentialMarginPaise = Math.max(0, stockRetailPaise - stockCostPaise);
  const stockUnits = ts?.stock_units_count ?? 0;
  const lowStockCount = ts?.low_stock_count ?? (summaryData?.alerts?.length ?? 0);
  const outOfStockCount = ts?.out_of_stock_count ?? 0;
  const newCustomersToday = ts?.new_customers_today ?? 0;
  const onDutyCount = ts?.on_duty_count ?? 1;
  const orgDirectoryHref = orgSlug ? `/org/${encodeURIComponent(orgSlug)}` : "/store";

  const shellGroups = useMemo<NavGroup[]>(() => {
    if (isSupplier) {
      return [
        {
          label: "Supplier Portal",
          items: [
            { href: "/suppliers/dashboard", label: "Dashboard", icon: LayoutDashboard },
            {
              href: "/suppliers/orders",
              label: "Purchase Orders",
              icon: ShoppingBag,
              badge: supplierBadges.orders > 0 ? supplierBadges.orders : undefined,
              badgeTone: "amber",
            },
            {
              href: "/suppliers/quotations",
              label: "Quotations",
              icon: Send,
              badge: supplierBadges.quotations > 0 ? supplierBadges.quotations : undefined,
              badgeTone: "brand",
            },
          ],
        },
      ];
    }

    if (isOrganization) {
      const isOrgHrefEnabled = (href: string) => {
        const mod = moduleKeyForHref(href);
        if (mod && businessModules[mod] === false) return false;
        const feat = featureKeyForHref(href);
        return !feat || businessFeatures[feat] !== false;
      };

      const canOrgItem = (item: NavGroup["items"][number]) =>
        Boolean(item.external || item.children) ||
        (isOrgHrefEnabled(item.href) && canAccessRoute(item.href, user.permissions, user.isOwner));

      const orgOwnerChildren = [
        { href: "/billing", label: "Billing", icon: CreditCard },
        { href: "/organization/banners", label: "Promo Banners", icon: ImageIcon },
        { href: "/settings", label: "General", icon: Settings },
      ].filter((child) => isOrgHrefEnabled(child.href) && canAccessRoute(child.href, user.permissions, user.isOwner));

      const orgSupplyChildren = [
        { href: "/organization/warehouses", label: "Warehouses", icon: Warehouse },
        { href: "/organization/inventory", label: "Central Inventory", icon: Boxes },
        { href: "/organization/enrollments", label: "Store Enrollment", icon: Store },
        { href: "/organization/indents", label: "Store Indents", icon: Truck },
      ].filter((child) => isOrgHrefEnabled(child.href) && canAccessRoute(child.href, user.permissions, user.isOwner));

      const orgGroups: NavGroup[] = [
        {
          label: "Main",
          items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard }].filter(canOrgItem),
        },
        {
          label: "Network",
          items: [
            { href: "/organization/stores", label: "Member Stores", icon: Store },
            { href: "/organization/locations", label: "Locations", icon: MapPin },
            ...(orgSupplyChildren.length > 0
              ? [
                  {
                    href: "/organization/warehouses",
                    label: "Central Supply",
                    icon: Warehouse,
                    children: orgSupplyChildren,
                  },
                ]
              : []),
            { href: "/fleet", label: "Fleet", icon: Truck },
            { href: "/organization/kiosk", label: "Hub Kiosk", icon: Tablet },
            {
              href: orgDirectoryHref,
              label: "Directory",
              icon: Globe,
              target: "_blank" as const,
              external: true,
            },
          ].filter(canOrgItem),
        },
        {
          label: "Administration",
          items: [
            { href: "/organization/team", label: "Team", icon: Users },
            { href: "/organization/reports", label: "Reports", icon: BarChart3 },
            ...(orgOwnerChildren.length > 0
              ? [
                  {
                    href: "/settings",
                    label: "Owner Settings",
                    icon: Settings,
                    children: orgOwnerChildren,
                  },
                ]
              : []),
          ].filter(canOrgItem),
        },
      ];

      return orgGroups.filter((g) => g.items.length > 0);
    }

    const hasFullHrmAccess = canAccessRoute("/hrm", user.permissions, user.isOwner);
    const hasStoreSettingsAccess =
      user.isOwner ||
      user.permissions.includes("settings.manage") ||
      user.permissions.includes("settings.store") ||
      user.permissions.includes("settings.hours") ||
      user.permissions.includes("settings.gateways") ||
      user.permissions.includes("settings.billing") ||
      user.permissions.includes("integrations.manage");

    const baseGroups: NavGroup[] = groups
      .map((group) => ({
        ...group,
        items: group.items
          .map((item) => {
            if (item.href === "/customers" && features["module.customers"] === false) {
              return null;
            }
            if (item.href === "/attendance" && hasFullHrmAccess) {
              return null;
            }
            const itemMod = moduleKeyForHref(item.href);
            // Allow Team (/branches parent) to still render its Staff & Permissions children when multi-branch is off.
            if (itemMod && businessModules[itemMod] === false && !(item.href === "/branches" && item.children?.length)) {
              return null;
            }

            if (item.children && item.children.length > 0) {
              const allowedChildren = item.children.filter((child) => {
                if (child.href === "/products/catalog" && !sharedCatalogEnabled) return false;
                const childMod = moduleKeyForHref(child.href);
                if (childMod && businessModules[childMod] === false) return false;
                return canAccessRoute(child.href, user.permissions, user.isOwner);
              });
              if (allowedChildren.length === 0) return null;
              const mappedChildren =
                item.href === "/online-store"
                  ? allowedChildren.map((child) =>
                      child.href === "/store" ? { ...child, href: visitStoreHref } : child,
                    )
                  : item.href === "/orders" && isLocationScoped && currentStore?.id
                    ? allowedChildren.map((child) =>
                        child.href === "/store-display"
                          ? { ...child, href: `/store-display?store_id=${currentStore.id}` }
                          : child,
                      )
                    : allowedChildren;
              return {
                ...item,
                children: mappedChildren,
              };
            }

            if (!canAccessRoute(item.href, user.permissions, user.isOwner)) {
              return null;
            }
            return item;
          })
          .filter((item): item is NonNullable<typeof item> => item !== null),
      }))
      .filter((group) => group.items.length > 0);

    return applySidebarLayout(baseGroups, sidebarLayout, businessFeatures);
  }, [
    isSupplier,
    supplierBadges.orders,
    supplierBadges.quotations,
    isOrganization,
    orgDirectoryHref,
    features,
    businessModules,
    businessFeatures,
    sidebarLayout,
    sharedCatalogEnabled,
    user.permissions,
    user.isOwner,
    visitStoreHref,
    isLocationScoped,
    currentStore?.id,
  ]);

  const renderConsoleLink = useCallback(
    (linkProps: {
      href: string;
      target?: string;
      rel?: string;
      className?: string;
      title?: string;
      "aria-label"?: string;
      onClick?: () => void;
      children: ReactNode;
    }) => (
      <Link
        href={linkProps.href}
        target={linkProps.target}
        rel={linkProps.target === "_blank" ? linkProps.rel ?? "noopener noreferrer" : linkProps.rel}
        className={linkProps.className}
        title={linkProps.title}
        aria-label={linkProps["aria-label"]}
        onClick={linkProps.onClick}
      >
        {linkProps.children}
      </Link>
    ),
    [],
  );

  if (maintenanceInfo?.active) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900 p-6 text-white">
        <div className="max-w-md w-full text-center space-y-6">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
            <Server className="h-8 w-8 animate-pulse" />
          </div>
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-3 py-1 text-xs font-semibold text-amber-400">
              <span className="h-2 w-2 rounded-full bg-amber-400 animate-ping" />
              HTTP 503 — SCHEDULED MAINTENANCE
            </span>
            <h1 className="text-2xl font-semibold tracking-tight text-white">
              Platform Maintenance in Progress
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              {maintenanceInfo.message ||
                `${brandConfig.app_name} is currently undergoing scheduled infrastructure upgrades. All data, sales ledgers, and transactions are securely preserved.`}
            </p>
          </div>

          {maintenanceInfo.until ? (
            <div className="rounded-xl border border-slate-800 bg-slate-800/50 p-3 text-xs text-slate-300">
              <span className="text-slate-500">Expected Resolution: </span>
              <strong className="text-white font-mono">{maintenanceInfo.until}</strong>
            </div>
          ) : null}

          <div className="pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition shadow"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Check System Status</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authState === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-3">
          <div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
          <span className="text-xs font-medium text-muted">Checking store session...</span>
        </div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-3">
          <span className="text-xs font-medium text-muted">Redirecting to sign in...</span>
        </div>
      </div>
    );
  }

  if (authState === "forbidden") {
    return (
      <ErrorView
        accent="violet"
        portalLabel="Store Console"
        title={authErrorTitle || "Access restricted"}
        description={
          authErrorMessage ||
          "You don't have permission to access this console. Contact your store owner if you need access."
        }
        onRetry={() => {
          setAuthErrorTitle(null);
          setAuthErrorMessage(null);
          setAuthState("checking");
          setAuthRetryTick((n) => n + 1);
        }}
        retryLabel="Check Access Again"
        homeHref="/login"
        homeLabel="Switch Account"
      />
    );
  }

  if (authState === "error") {
    return (
      <ErrorView
        accent="violet"
        portalLabel="Store Console"
        title="Service temporarily unavailable"
        description={
          authErrorMessage ||
          "We could not load your store session right now. Your sign-in is preserved — retry below."
        }
        onRetry={() => {
          setAuthErrorTitle(null);
          setAuthErrorMessage(null);
          setAuthState("checking");
          setAuthRetryTick((n) => n + 1);
        }}
        retryLabel="Retry Connection"
        homeHref="/login"
        homeLabel="Sign In Again"
      />
    );
  }

  const activeStoreRole =
    currentStore?.location_role ??
    allStores.find((s) => s.id === currentStore?.id)?.location_role ??
    allStores[0]?.location_role ??
    null;
  const isPinnedWarehouse = activeStoreRole === "warehouse" || activeStoreRole === "dark_store";
  const canManageLanguages = canAccessRoute("/settings/localization", user.permissions, user.isOwner);
  const canViewLiveOrders =
    !isSupplier &&
    !isOrganization &&
    businessModules.orders !== false &&
    (user.isOwner ||
      user.permissions.includes("orders.view") ||
      user.permissions.includes("orders.manage"));
  const bellShouldAnimate = unreadCount > 0 && !notificationsOpen;
  const ordersShouldAnimate = hasUnseenOrders;

  return (
    <AppShell
      product={brand === "Store" && brandConfig.white_label ? brandConfig.app_name : brand}
      logoUrl={logoUrl || brandConfig.logo_light_url || undefined}
      darkLogoUrl={darkLogoUrl || brandConfig.logo_dark_url || undefined}
      logoWidthPx={Math.max(120, logoWidthPx || 136)}
      showStoreNameWithLogo={showStoreNameWithLogo}
      showGroupHeaders={isSupplier || isOrganization ? true : (sidebarLayout?.show_headings ?? true)}
      showSidebarClock={false}
      accent="violet"
      storageKeyPrefix="console"
      showChildCounts={isOrganization}
      onLogout={handleLogout}
      profileHref="/settings/account"
      manageLanguagesHref={canManageLanguages ? "/settings/localization" : undefined}
      manageLanguagesLabel="Store language settings"
      groups={shellGroups}
      renderLink={renderConsoleLink}
      pathname={pathname}
      user={user}
      notificationsSlot={
        !isOrganization ? (
          <div className="flex items-center gap-1">
            {canViewLiveOrders ? (
              <button
                type="button"
                onClick={() => {
                  setHasUnseenOrders(false);
                  router.push("/orders");
                }}
                title="Live Orders"
                aria-label={
                  pendingOrdersCount > 0
                    ? `Live Orders (${pendingOrdersCount} active)`
                    : "Live Orders"
                }
                className={`group relative inline-flex size-9 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-surface-muted hover:text-ink ${
                  ordersShouldAnimate
                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : "text-muted"
                }`}
              >
                {ordersShouldAnimate ? (
                  <span
                    aria-hidden="true"
                    className="selfx-attention-ripple absolute inset-0 rounded-full border-2 border-amber-500/70 bg-amber-500/15"
                  />
                ) : null}
                <ShoppingBag
                  size={19}
                  strokeWidth={1.75}
                  className={ordersShouldAnimate ? "selfx-bell-swing" : ""}
                />
                {pendingOrdersCount > 0 || ordersShouldAnimate ? (
                  <span
                    className={`absolute -end-1 -top-0.5 inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none ring-2 ring-surface tabular-nums ${
                      ordersShouldAnimate
                        ? "selfx-badge-bounce bg-amber-500 text-white"
                        : "bg-accent text-accent-ink"
                    }`}
                  >
                    {pendingOrdersCount > 99
                      ? "99+"
                      : Math.max(1, pendingOrdersCount)}
                  </span>
                ) : null}
                <span className="pointer-events-none absolute -bottom-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                  Live Orders
                </span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={openNotificationsDrawer}
              title="Notifications"
              aria-label={
                unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"
              }
              className={`group relative inline-flex size-9 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-surface-muted hover:text-ink ${
                bellShouldAnimate
                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                  : "text-muted"
              }`}
            >
              {bellShouldAnimate ? (
                <span
                  aria-hidden="true"
                  className="selfx-attention-ripple absolute inset-0 rounded-full border-2 border-rose-500/70 bg-rose-500/15"
                />
              ) : null}
              <Bell
                size={19}
                strokeWidth={1.75}
                className={bellShouldAnimate ? "selfx-bell-swing" : ""}
              />
              {unreadCount > 0 ? (
                <span
                  className={`absolute -end-1 -top-0.5 inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10.5px] font-semibold leading-none text-white ring-2 ring-surface tabular-nums ${
                    bellShouldAnimate ? "selfx-badge-bounce" : ""
                  }`}
                >
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              ) : null}
              <span className="pointer-events-none absolute -bottom-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                Notifications
              </span>
            </button>
          </div>
        ) : undefined
      }
      locationSlot={
        isSupplier ? (
          <div
            className="flex w-full items-center gap-2.5 rounded-2xl border border-accent/25 bg-accent-soft/60 px-2.5 py-2 text-left"
            title="Supplier Portal Workspace"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
              <Truck size={15} strokeWidth={1.75} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">
                Supplier Portal
              </span>
              <span className="block truncate text-[13px] font-semibold text-ink">
                {supplierLabel || user.name}
              </span>
            </span>
          </div>
        ) : isOrganization ? (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-accent/20 bg-accent-soft px-2.5 py-1 text-[11.5px] font-semibold text-accent">
            <Building2 size={13} strokeWidth={1.75} />
            <span>Organization</span>
          </div>
        ) : isFranchisee ? (
          <div
            className="flex w-full items-center gap-2.5 rounded-2xl border border-orange-200 bg-orange-50/70 px-2.5 py-2 text-left"
            title="Pinned franchise branch outlet"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-orange-100 text-orange-600">
              <Building2 size={15} strokeWidth={1.75} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-orange-700">
                Franchise Outlet
              </span>
              <span className="block truncate text-[13px] font-semibold text-ink">
                {currentStore?.name || brand}
              </span>
            </span>
          </div>
        ) : isLocationScoped && allStores.length <= 1 ? (
          <div
            className="flex w-full items-center gap-2.5 rounded-2xl border border-sky-200 bg-sky-50/75 px-2.5 py-2 text-left dark:border-sky-900/60 dark:bg-sky-950/35"
            title={
              isPinnedWarehouse
                ? "Assigned warehouse (locked to your account)"
                : "Assigned branch location (locked to your account)"
            }
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300">
              {isPinnedWarehouse ? <Warehouse size={15} strokeWidth={1.75} /> : <Store size={15} strokeWidth={1.75} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-sky-700 dark:text-sky-300">
                <Lock size={10} strokeWidth={1.75} />
                {isPinnedWarehouse ? "Assigned Warehouse" : "Assigned Branch"}
              </span>
              <span className="block truncate text-[13px] font-semibold text-ink">
                {currentStore?.name || allStores[0]?.name || brand}
              </span>
            </span>
          </div>
        ) : (
          <div className="relative">
            <button
              type="button"
              onClick={() => setBranchDropdownOpen(!branchDropdownOpen)}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-2xl border border-line bg-bg px-2.5 py-2 text-left transition hover:border-accent/40"
              title={isLocationScoped ? "Switch assigned location" : "Switch branch location"}
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
                {isPinnedWarehouse ? <Warehouse size={15} strokeWidth={1.75} /> : <MapPin size={15} strokeWidth={1.75} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                  {isPinnedWarehouse ? "Warehouse" : "Branch"}
                </span>
                <span className="block truncate text-[13px] font-semibold text-ink">
                  {currentStore?.name || brand}
                </span>
              </span>
              <ChevronDown size={15} strokeWidth={1.75} className={`shrink-0 text-muted transition-transform ${branchDropdownOpen ? "rotate-180" : ""}`} />
            </button>
            {branchDropdownOpen ? (
              <div className="absolute left-0 right-0 top-full z-50 mt-1.5 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
                <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
                  {isLocationScoped ? "Assigned locations" : "Active branch"}
                </div>
                <div className="max-h-48 space-y-0.5 overflow-y-auto">
                  {allStores.length > 0 ? (
                    allStores.map((st) => {
                      const isWh = st.location_role === "warehouse" || st.location_role === "dark_store";
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setBranchDropdownOpen(false);
                            void handleSwitchBranch(st.id);
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
                            currentStore?.id === st.id ? "bg-accent-soft text-accent" : "text-ink hover:bg-bg"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {isWh ? (
                              <Warehouse size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
                            ) : (
                              <Store size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
                            )}
                            <span className="min-w-0 truncate">{st.name}</span>
                          </span>
                          {currentStore?.id === st.id ? <Check size={13} strokeWidth={1.75} className="shrink-0" /> : null}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2.5 py-2 text-xs text-muted">No other branches registered</div>
                  )}
                </div>
                {(user.isOwner ||
                  user.permissions.includes("branches.manage") ||
                  user.permissions.includes("settings.manage")) ? (
                  <div className="mt-1 border-t border-line/70 pt-1">
                    <a
                      href="/branches"
                      onClick={() => setBranchDropdownOpen(false)}
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-muted hover:bg-bg hover:text-ink"
                    >
                      <Building2 size={12} strokeWidth={1.75} />
                      Manage locations
                    </a>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      }
      actions={
        isSupplier ? (
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11.5px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 size={13} strokeWidth={1.75} />
              Connected to {brand}
            </span>
          </div>
        ) : isOrganization ? (
          <div className="flex items-center gap-2">
            {trialBanner?.is_trial ? (
              <Link
                href="/billing"
                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-amber-300/80 bg-amber-50 px-3 text-[11.5px] font-semibold text-amber-900 transition hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <Clock size={13} strokeWidth={1.75} />
                <span>
                  {trialBanner.trial_days_remaining}d left in trial
                </span>
              </Link>
            ) : trialBanner?.is_trial_expired ? (
              <Link
                href="/billing"
                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-rose-300/80 bg-rose-50 px-3 text-[11.5px] font-semibold text-rose-800 transition hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
              >
                <AlertTriangle size={13} strokeWidth={1.75} />
                <span>Trial ended</span>
              </Link>
            ) : null}
            {viewing ? (
              <div className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-amber-200/90 bg-amber-50/90 pl-3 pr-1 text-[12px] font-medium text-amber-900 shadow-2xs dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                <Eye size={13} strokeWidth={1.75} className="text-amber-600 dark:text-amber-400" />
                <span className="max-w-[160px] truncate">Viewing as {viewing}</span>
                <button
                  type="button"
                  onClick={() => void stopViewing()}
                  className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full bg-amber-500 px-2.5 text-[11.5px] font-semibold text-white transition hover:bg-amber-600"
                >
                  <LogOut size={12} strokeWidth={1.75} />
                  Exit
                </button>
              </div>
            ) : null}
            <a
              href={orgDirectoryHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <ExternalLink size={13} strokeWidth={1.75} className="text-muted" />
              <span className="hidden sm:inline">Open directory</span>
            </a>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 sm:gap-2">
            {isFranchisee ? (
              <a
                href="/franchise-portal"
                className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 text-[12px] font-semibold text-orange-600 transition hover:bg-orange-100"
              >
                <Building2 size={13} strokeWidth={1.75} />
                <span className="hidden sm:inline">Franchise Portal</span>
                <ExternalLink size={12} strokeWidth={1.75} />
              </a>
            ) : null}
            {viewing && !isOrganization ? (
              <>
                {trialBanner?.is_trial ? (
                  <span className="inline-flex h-8.5 items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 text-[11.5px] font-semibold text-orange-700">
                    <Clock size={13} strokeWidth={1.75} />
                    {trialBanner.trial_days_remaining} day{trialBanner.trial_days_remaining === 1 ? "" : "s"} left in trial
                  </span>
                ) : trialBanner?.is_trial_expired ? (
                  <span className="inline-flex h-8.5 items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 text-[11.5px] font-semibold text-orange-700">
                    <Clock size={13} strokeWidth={1.75} />
                    Trial ended
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void stopViewing()}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 text-[12px] font-semibold text-amber-800 transition hover:bg-amber-100"
                >
                  <LogOut size={14} strokeWidth={1.75} />
                  Leave impersonation
                </button>
              </>
            ) : null}
            {hoursStatus &&
            (user.isOwner ||
              user.permissions.includes("settings.hours") ||
              user.permissions.includes("settings.manage")) ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHoursDropdownOpen((v) => !v)}
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium transition-colors ${
                    hoursStatus.open_now
                      ? "border-emerald-200/80 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100/75"
                      : "border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100/75"
                  }`}
                  title="Online storefront & kiosk ordering availability"
                >
                  <span
                    className={`size-2 rounded-full ${
                      hoursStatus.open_now ? "bg-emerald-500" : "bg-rose-500"
                    }`}
                  />
                  <span>{hoursStatus.open_now ? "Open" : "Closed"}</span>
                  <ChevronDown size={13} strokeWidth={1.75} className="opacity-75" />
                </button>

                {hoursDropdownOpen ? (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setHoursDropdownOpen(false)} />
                    <div className="absolute right-0 top-11 z-40 w-72 rounded-2xl border border-line bg-surface p-2 shadow-xl">
                      <div className="border-b border-line/70 px-2.5 py-2">
                        <p className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                          Customer ordering
                        </p>
                        <p className="mt-0.5 text-[12.5px] text-muted">
                          Controls online storefront &amp; self-order kiosks. Staff POS always stays open.
                        </p>
                      </div>
                      <div className="mt-1.5 space-y-1">
                        <button
                          type="button"
                          disabled={hoursToggling}
                          onClick={() => void handleToggleOrderingStatus(true)}
                          className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left transition ${
                            hoursStatus.is_open
                              ? "bg-emerald-50 text-emerald-800"
                              : "text-ink hover:bg-bg"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Power size={14} strokeWidth={1.75} className="text-emerald-600" />
                            <div>
                              <p className="text-[13.5px] font-semibold">Open</p>
                              <p className="text-[12px] text-muted">Accepting storefront &amp; kiosk orders</p>
                            </div>
                          </div>
                          {hoursStatus.is_open ? <Check size={14} strokeWidth={1.75} className="text-emerald-600" /> : null}
                        </button>
                        <button
                          type="button"
                          disabled={hoursToggling}
                          onClick={() => void handleToggleOrderingStatus(false)}
                          className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left transition ${
                            !hoursStatus.is_open
                              ? "bg-rose-50 text-rose-800"
                              : "text-ink hover:bg-bg"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Power size={14} strokeWidth={1.75} className="text-rose-600" />
                            <div>
                              <p className="text-[13.5px] font-semibold">Closed</p>
                              <p className="text-[12px] text-muted">Pause customer ordering immediately</p>
                            </div>
                          </div>
                          {!hoursStatus.is_open ? <Check size={14} strokeWidth={1.75} className="text-rose-600" /> : null}
                        </button>
                      </div>
                      {!hoursStatus.open_now && hoursStatus.status_reason === "outside_hours" && hoursStatus.next_open_label ? (
                        <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-800">
                          Outside weekly shifts · {hoursStatus.next_open_label}
                        </div>
                      ) : null}
                      <div className="mt-1.5 border-t border-line/70 pt-1.5">
                        <Link
                          href="/settings/hours"
                          onClick={() => setHoursDropdownOpen(false)}
                          className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold text-accent hover:bg-bg"
                        >
                          <span>Store hours settings</span>
                          <ArrowRight size={13} strokeWidth={1.75} />
                        </Link>
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
            {(user.isOwner ||
              user.permissions.includes("pos.sell") ||
              user.permissions.includes("pos.access") ||
              user.permissions.includes("*")) && (
              <a
                href="/pos"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-full bg-accent px-4 text-xs font-semibold tracking-wide text-accent-ink shadow-sm transition-colors hover:bg-accent-hover"
              >
                <Calculator size={15} strokeWidth={1.75} />
                <span>POS</span>
              </a>
            )}

            {/* Today's Summary Trigger Button in Top Header */}
            {(user.isOwner || user.permissions.includes("reports.view")) && (
              <button
                type="button"
                onClick={openSummaryDrawer}
                title="Today's Summary (Day Ledger)"
                aria-label="Today's Summary"
                className="group relative inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-muted hover:text-ink"
              >
                <PieChart size={19} strokeWidth={1.75} />
                <span className="pointer-events-none absolute -bottom-8 left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                  Today&apos;s Summary
                </span>
              </button>
            )}
          </div>
        )
      }
    >
      {trialBanner && !trialBanner.covered_by_org ? (
        trialBanner.is_trial_expired ? (
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-900 dark:text-red-100 shadow-xs">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-red-500/20 text-red-700 dark:text-red-300">
                <Clock className="h-4 w-4" />
              </span>
              <div>
                <span className="font-bold">Trial Expired:</span> Your free trial of{" "}
                <strong>{trialBanner.plan_name}</strong> ended
                {trialBanner.trial_ends_at ? ` on ${new Date(trialBanner.trial_ends_at).toLocaleDateString()}` : ""}.
                Upgrade your subscription to restore full premium access.
              </div>
            </div>
            <a
              href="/billing"
              className="inline-flex items-center justify-center rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors shrink-0"
            >
              Upgrade Subscription
            </a>
          </div>
        ) : trialBanner.is_trial ? (
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-950 dark:text-indigo-100 shadow-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <Clock className="h-3 w-3" /> Trial Version
              </span>
              <span className="font-semibold text-foreground">{trialBanner.plan_name}</span>
              {trialBanner.trial_starts_at && (
                <span className="text-muted">
                  Started: <strong className="text-foreground">{new Date(trialBanner.trial_starts_at).toLocaleDateString()}</strong>
                </span>
              )}
              {trialBanner.trial_ends_at && (
                <span className="text-muted">
                  Expires: <strong className="text-foreground">{new Date(trialBanner.trial_ends_at).toLocaleDateString()}</strong>
                </span>
              )}
              <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono font-bold text-indigo-700 dark:text-indigo-300">
                {trialBanner.trial_days_remaining} day{trialBanner.trial_days_remaining === 1 ? "" : "s"} remaining
              </span>
            </div>
            <a
              href="/billing"
              className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors shrink-0"
            >
              Upgrade Now &rarr;
            </a>
          </div>
        ) : null
      ) : null}
      {authState === "authenticated" && !canAccessRoute(pathname, user.permissions, user.isOwner) ? (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 mb-4 border border-amber-500/20">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-bold text-ink mb-1">Access Restricted</h2>
          <p className="max-w-md text-xs text-muted mb-6">
            Your assigned role (<span className="font-semibold text-ink capitalize">{user.role}</span>) does not have permission to view this module. Please contact your store administrator to adjust role privileges in <span className="font-mono text-[11px]">Team &gt; Staff</span>.
          </p>
          <div className="flex items-center gap-2">
            <a
              href="/"
              className="inline-flex h-9 items-center justify-center rounded-[8px] border border-line bg-surface px-4 text-xs font-semibold text-ink shadow-2xs hover:bg-bg"
            >
              Return to Dashboard
            </a>
            {(user.isOwner ||
              user.permissions.includes("pos.sell") ||
              user.permissions.includes("pos.access") ||
              user.permissions.includes("*")) && (
              <a
                href="/pos"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center justify-center rounded-[8px] bg-accent px-4 text-xs font-semibold text-accent-ink shadow-2xs hover:opacity-95"
              >
                Open POS Register
              </a>
            )}
          </div>
        </div>
      ) : authState === "authenticated" &&
        moduleKeyForHref(pathname) &&
        businessModules[moduleKeyForHref(pathname)!] === false ? (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-500/10 text-slate-600 mb-4 border border-slate-500/20">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-bold text-ink mb-1">Module Disabled by Platform Administrator</h2>
          <p className="max-w-md text-xs text-muted mb-6">
            The <span className="font-semibold text-ink">{moduleKeyForHref(pathname)}</span> business module is currently turned off for this store. Contact {brandConfig.short_name} platform support if you need it enabled.
          </p>
          <Link
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-[8px] border border-line bg-surface px-4 text-xs font-semibold text-ink shadow-2xs hover:bg-bg"
          >
            Return to Dashboard
          </Link>
        </div>
      ) : authState === "authenticated" &&
        featureKeyForHref(pathname) &&
        businessFeatures[featureKeyForHref(pathname)!] === false ? (
        <div className="flex min-h-[50vh] flex-col items-center justify-center p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 mb-4 border border-amber-500/20">
            <Lock className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-bold text-ink mb-1">Feature Disabled by Platform Administrator</h2>
          <p className="max-w-md text-xs text-muted mb-6">
            The <span className="font-mono font-semibold text-ink">{featureKeyForHref(pathname)}</span> feature is currently disabled for this store. Contact {brandConfig.short_name} platform support if you need access enabled.
          </p>
          <Link
            href="/"
            className="inline-flex h-9 items-center justify-center rounded-[8px] border border-line bg-surface px-4 text-xs font-semibold text-ink shadow-2xs hover:bg-bg"
          >
            Return to Dashboard
          </Link>
        </div>
      ) : (
        children
      )}

      {/* TODAY'S SUMMARY SLIDE-OVER DRAWER (Matches Image 2 Day Ledger UI) */}
      {summaryOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]">
          <div className="fixed inset-0" onClick={() => setSummaryOpen(false)} />
          <aside className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-slate-200 bg-bg text-slate-900 shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                  DAY LEDGER
                </div>
                <h2 className="mt-0.5 text-lg font-semibold tracking-tight text-slate-900">
                  Today&apos;s summary
                </h2>
                <p className="text-xs font-medium text-slate-500">
                  {ts?.date_label ||
                    new Date().toLocaleDateString("en-IN", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadTodaySummary()}
                  title="Refresh ledger"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${summaryLoading ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setSummaryOpen(false)}
                  title="Close"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Ledger Body */}
            <div className="flex-1 space-y-3.5 overflow-y-auto p-4">
              {/* 1. NET SALES HERO CARD */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      NET SALES
                    </div>
                    <div className="num mt-1 text-2xl font-semibold tracking-tight text-slate-900">
                      {formatInrPaise(netSalesPaise)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="num rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                      {billsCount} bills
                    </span>
                    <span className="num rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                      {itemsSoldQty} items
                    </span>
                  </div>
                </div>

                {/* In / Out Progress Split Bar */}
                <div className="mt-3.5 pt-3 border-t border-slate-100">
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="bg-emerald-500 transition-all duration-300"
                      style={{ width: `${inPct}%` }}
                    />
                    <div
                      className="bg-amber-500 transition-all duration-300"
                      style={{ width: `${100 - inPct}%` }}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11.5px] font-semibold">
                    <span className="flex items-center gap-1.5 text-slate-600">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      In <strong className="num text-slate-900">{formatInrPaise(inPaise)}</strong>
                    </span>
                    <span className="flex items-center gap-1.5 text-slate-600">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      Out <strong className="num text-slate-900">{formatInrPaise(outPaise)}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. SIDE-BY-SIDE SALES & PURCHASES BREAKDOWN */}
              <div className="grid grid-cols-2 gap-3">
                {/* SALES CARD */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      SALES
                    </span>
                    <span className="num text-[11px] font-medium text-slate-400">
                      {billsCount} bills
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Gross</span>
                      <span className="num font-semibold text-slate-900">{formatInrPaise(grossSalesPaise)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Discount</span>
                      <span className="num font-medium text-slate-700">{formatInrPaise(discountPaise)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Tax</span>
                      <span className="num font-medium text-slate-700">{formatInrPaise(taxPaise)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Returns</span>
                      <span className="num font-medium text-slate-700">{formatInrPaise(returnsPaise)}</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-100 pt-1.5 font-semibold text-slate-900">
                      <span>Net</span>
                      <span className="num text-emerald-600">{formatInrPaise(netSalesPaise)}</span>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[10.5px] font-semibold">
                    <span className="num text-slate-500">Collected {formatInrPaise(inPaise)}</span>
                  </div>
                </div>

                {/* PURCHASES CARD */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                      PURCHASES
                    </span>
                    <span className="num text-[11px] font-medium text-slate-400">
                      {purchasesBills} bills
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Gross</span>
                      <span className="num font-semibold text-slate-900">{formatInrPaise(purchasesGross)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Discount</span>
                      <span className="num font-medium text-slate-700">₹0.00</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Tax</span>
                      <span className="num font-medium text-slate-700">₹0.00</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Returns</span>
                      <span className="num font-medium text-slate-700">₹0.00</span>
                    </div>
                    <div className="flex justify-between border-t border-slate-100 pt-1.5 font-semibold text-slate-900">
                      <span>Net</span>
                      <span className="num text-slate-900">{formatInrPaise(purchasesGross)}</span>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[10.5px] font-semibold">
                    <span className="num text-slate-500">Sent {formatInrPaise(purchasesSent)}</span>
                    <span className="num text-amber-600">Due {formatInrPaise(purchaseDue)}</span>
                  </div>
                </div>
              </div>

              {/* 3. PROFIT CARD */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                    PROFIT
                  </span>
                  <span className="num rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                    {profitMarginPct}% margin
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-3 divide-x divide-slate-100 text-xs">
                  <div className="pr-2">
                    <div className="text-[11px] text-slate-500">COGS</div>
                    <div className="num mt-0.5 font-semibold text-slate-900">{formatInrPaise(cogsPaise)}</div>
                  </div>
                  <div className="px-2.5">
                    <div className="text-[11px] text-slate-500">Gross profit</div>
                    <div className="num mt-0.5 font-semibold text-emerald-600">{formatInrPaise(grossProfitPaise)}</div>
                  </div>
                  <div className="pl-2.5">
                    <div className="text-[11px] text-slate-500">Net profit</div>
                    <div className="num mt-0.5 font-semibold text-slate-900">{formatInrPaise(netProfitPaise)}</div>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                  <span>
                    Tax collected <strong className="num text-slate-800">{formatInrPaise(taxPaise)}</strong>
                  </span>
                  <span>
                    Expenses <strong className="num text-slate-800">₹0.00</strong>
                  </span>
                </div>
              </div>

              {/* 4. PAYMENTS BY METHOD CARD */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <div className="border-b border-slate-100 pb-2 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                  PAYMENTS BY METHOD
                </div>
                <table className="mt-2 w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-400">
                      <th className="py-1.5 text-left">Method</th>
                      <th className="py-1.5 text-right">Received</th>
                      <th className="py-1.5 text-right">Sent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(summaryData?.payments ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-4 text-center text-xs text-slate-400">
                          No payments recorded today
                        </td>
                      </tr>
                    ) : (
                      (summaryData?.payments ?? []).map((p) => (
                        <tr key={p.method}>
                          <td className="py-2 font-semibold uppercase text-slate-800">{p.method}</td>
                          <td className="num py-2 text-right font-semibold text-emerald-600">
                            {formatInrPaise(p.amount_paise)}
                          </td>
                          <td className="num py-2 text-right text-slate-500">₹0.00</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* 5. STOCK VALUATION CARD */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                    STOCK
                  </span>
                  <span className="num text-[11px] font-semibold text-slate-500">
                    {stockUnits} units
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-3 divide-x divide-slate-100 text-xs">
                  <div className="pr-2">
                    <div className="text-[11px] text-slate-500">At cost</div>
                    <div className="num mt-0.5 font-semibold text-slate-900">{formatInrPaise(stockCostPaise)}</div>
                  </div>
                  <div className="px-2.5">
                    <div className="text-[11px] text-slate-500">At retail</div>
                    <div className="num mt-0.5 font-semibold text-slate-900">{formatInrPaise(stockRetailPaise)}</div>
                  </div>
                  <div className="pl-2.5">
                    <div className="text-[11px] text-slate-500">Potential margin</div>
                    <div className="num mt-0.5 font-semibold text-emerald-600">{formatInrPaise(potentialMarginPaise)}</div>
                  </div>
                </div>
              </div>

              {/* 6. BOTTOM 3 SUMMARY CARDS (New customers, Low stock, On duty) */}
              <div className="grid grid-cols-3 gap-2.5 pb-2">
                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <Users className="h-4 w-4 text-slate-500" />
                    <span className="num text-base font-semibold text-slate-900">{newCustomersToday}</span>
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold text-slate-600">New customers</div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <Bell className="h-4 w-4 text-amber-500" />
                    <span className="num text-base font-semibold text-slate-900">{lowStockCount}</span>
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold text-slate-600">Low stock</div>
                  <div className="num text-[10px] font-semibold text-rose-600">
                    {outOfStockCount} out of stock
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <Clock className="h-4 w-4 text-emerald-600" />
                    <span className="num text-base font-semibold text-slate-900">{onDutyCount}</span>
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold text-slate-600">On duty</div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      ) : null}
      {/* NOTIFICATIONS RIGHT-SIDE SLIDE-OVER PANEL */}
      {notificationsOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]">
          <div className="fixed inset-0" onClick={() => setNotificationsOpen(false)} />
          <aside className="relative z-10 flex h-full w-full max-w-[440px] flex-col border-l border-slate-200 bg-bg text-slate-900 shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Bell className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    ACTIVITY &amp; ALERTS
                  </div>
                  <h2 className="mt-0.5 text-base font-semibold tracking-tight text-slate-900">
                    Notifications
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                      {notificationsSummary?.total ?? notificationsList.length} Total
                    </span>
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                      {notificationsSummary?.sent ?? 0} Sent
                    </span>
                    {(notificationsSummary?.failed ?? 0) > 0 ? (
                      <span className="rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                        {notificationsSummary?.failed} Failed
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadNotifications()}
                  title="Refresh notifications"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${notificationsLoading ? "animate-spin" : ""}`} />
                </button>
                {notificationsList.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void handleClearAllNotifications()}
                    disabled={notifClearing}
                    title="Clear all notifications"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setNotificationsOpen(false)}
                  title="Close notifications"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Channel Filter & Search Bar */}
            <div className="border-b border-slate-200 bg-white px-4 py-3 space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={notifSearch}
                  onChange={(e) => setNotifSearch(e.target.value)}
                  placeholder="Search orders, alerts, or recipients..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-accent focus:bg-white"
                />
                {notifSearch ? (
                  <button
                    type="button"
                    onClick={() => setNotifSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : null}
              </div>

              {!isSupplier ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: "All" },
                      { id: "system", label: "System" },
                      { id: "sms", label: "SMS" },
                      { id: "whatsapp", label: "WhatsApp" },
                      { id: "email", label: "Email" },
                    ] as const
                  ).map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setNotifChannelFilter(ch.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                        notifChannelFilter === ch.id
                          ? "bg-accent text-accent-ink shadow-2xs"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Scrollable Notifications Feed */}
            <div className="flex-1 space-y-2.5 overflow-y-auto p-4">
              {notificationsLoading && notificationsList.length === 0 ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((k) => (
                    <div key={k} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white p-3.5" />
                  ))}
                </div>
              ) : notificationsList.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-14 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                    <Bell className="h-5 w-5" />
                  </div>
                  <p className="mt-3 text-xs font-semibold text-slate-800">No notifications yet</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {notifSearch || notifChannelFilter !== "all"
                      ? "Try clearing your search or channel filter."
                      : "Order confirmations, delivery alerts, and gateway events appear here."}
                  </p>
                </div>
              ) : (
                notificationsList.map((row) => {
                  const meta = resolveNotificationMeta(row, isSupplier);
                  const CategoryIcon = meta.Icon;
                  const isUnread = "read_at" in row && !row.read_at;

                  return (
                    <div
                      key={row.id}
                      onClick={() => {
                        if (meta.actionUrl || isUnread) {
                          void handleNotificationItemClick(row, meta.actionUrl);
                        }
                      }}
                      className={`group rounded-xl border p-3.5 shadow-2xs transition ${
                        isUnread
                          ? "border-accent/35 bg-accent-soft/25 hover:border-accent/60"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      } ${meta.actionUrl ? "cursor-pointer" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className={`grid size-8 shrink-0 place-items-center rounded-lg border ${meta.iconStyle}`}
                          >
                            <CategoryIcon className="h-4 w-4" />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isUnread ? (
                                <span
                                  aria-label="Unread"
                                  className="inline-block size-1.5 shrink-0 rounded-full bg-rose-500"
                                />
                              ) : null}
                              <span className="text-xs font-semibold text-slate-900">{meta.title}</span>
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.categoryBadgeClass}`}
                              >
                                {meta.categoryLabel}
                              </span>
                              {row.status === "sent" ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="h-2.5 w-2.5" />
                                  Sent
                                </span>
                              ) : row.status === "not_configured" ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  Not Configured
                                </span>
                              ) : row.status === "failed" ? (
                                <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 border border-rose-200">
                                  <ShieldAlert className="h-2.5 w-2.5" />
                                  Failed
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[11.5px] leading-relaxed text-slate-600">
                              {row.body?.trim() || row.detail}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span className="inline-flex items-center gap-1 text-[10.5px] text-slate-400">
                                <Clock className="h-2.5 w-2.5" />
                                {new Date(row.created_at).toLocaleString("en-IN", {
                                  day: "numeric",
                                  month: "short",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              {meta.actionUrl ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleNotificationItemClick(row, meta.actionUrl);
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  <span>{meta.linkLabel}</span>
                                  <ArrowRight className="h-2.5 w-2.5" />
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteNotification(row.id);
                          }}
                          disabled={deletingNotifId === row.id}
                          title="Dismiss notification"
                          className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Drawer Footer */}
            {isSupplier ? (
              <div className="flex items-center justify-between border-t border-slate-200 bg-white px-5 py-3">
                <span className="text-[11.5px] font-medium text-slate-500">
                  Supplier Portal alerts
                </span>
                <Link
                  href="/suppliers/orders"
                  onClick={() => setNotificationsOpen(false)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-95"
                >
                  <span>Purchase Orders</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            ) : (
              <div className="flex items-center justify-between border-t border-slate-200 bg-white px-5 py-3">
                {canAccessRoute("/marketing", user.permissions, user.isOwner) ? (
                  <Link
                    href="/marketing/settings"
                    onClick={() => setNotificationsOpen(false)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Gateway Settings</span>
                  </Link>
                ) : (
                  <span />
                )}
                <Link
                  href="/notifications"
                  onClick={() => setNotificationsOpen(false)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-95"
                >
                  <span>View Full Log</span>
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            )}
          </aside>
        </div>
      ) : null}

      {!isSupplier &&
        (isOrganization || user.isOwner || user.permissions.includes("ai.tools")) &&
        businessModules.ai_assistant !== false && (
        <TenantAiAssistantWidget />
      )}
    </AppShell>
  );
}

function beep() {
  try {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const level = context.createGain();
    tone.frequency.value = 880;
    level.gain.value = 0.04;
    tone.connect(level);
    level.connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.12);
    tone.onended = () => void context.close();
  } catch {
    // Ignore browser autoplay restrictions or missing Web Audio API
  }
}

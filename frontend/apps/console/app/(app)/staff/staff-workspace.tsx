"use client";

import {
  AlertTriangle,
  Boxes,
  Briefcase,
  Building2,
  Check,
  Crown,
  Eye,
  EyeOff,
  FileBarChart,
  Globe,
  Info,
  KeyRound,
  Lock,
  MapPin,
  Monitor,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Store,
  Trash2,
  Truck,
  UserCheck,
  Users,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { confirmAction, notify, StatusBadge } from "@selfx/ui";

type LocationOption = {
  id: string;
  name: string;
  code?: string | null;
  location_role: "store" | "warehouse";
};

type StaffMember = {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: string | null;
  role_assigned?: boolean;
  status: string;
  status_badge?: string;
  has_pin?: boolean;
  last_login_at?: string | null;
  hrm_employee_id?: string | null;
  hrm_store_id?: string | null;
  employee_code?: string | null;
  department_name?: string | null;
  designation_name?: string | null;
  portal_enabled?: boolean | null;
  assigned_store_ids?: string[];
  assigned_stores?: {
    id: string;
    name: string;
    code?: string | null;
    location_role?: string | null;
  }[];
};

type RoleItem = {
  id: string;
  code: string;
  name: string;
  system: boolean;
  staff_count: number;
  permissions: string[];
};

type PermissionGroup = {
  group: string;
  items: { key: string; label: string; desc: string }[];
};

const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    group: "Counter POS & Shift Operations",
    items: [
      { key: "pos.sell", label: "Create POS Bills & Checkout", desc: "Ring up items, scan barcodes, hold bills, and collect tenders" },
      { key: "pos.discount", label: "Apply Line & Bill Discounts", desc: "Apply manual line or bill discounts during counter checkout" },
      { key: "pos.returns", label: "Process Returns & Exchanges", desc: "Issue credit notes, customer refunds, and item exchanges" },
      { key: "pos.void", label: "Void / Cancel Completed Bills", desc: "Void posted POS bills with mandatory reason audit trail" },
      { key: "pos.shift", label: "Open / Close Shifts & Cash Drawer", desc: "Open/close register shifts, record cash drops, and view X/Z readings" },
    ],
  },
  {
    group: "Products, Catalog & AI Tools",
    items: [
      { key: "catalog.view", label: "View Products, Prices & Barcodes", desc: "Browse store catalog, MRPs, categories, and generate barcode labels" },
      { key: "catalog.manage", label: "Create & Edit Products, Brands & Categories", desc: "Add, edit, duplicate, or delete items, categories, brands, and units" },
      { key: "products.price_override", label: "Bulk Price Updates & Override", desc: "Import and override selling prices or MRPs across products" },
      { key: "products.import_export", label: "Bulk Product CSV Import & Export", desc: "Upload spreadsheets and bulk import items into store catalog" },
      { key: "catalog.time_slots", label: "Manage Menu & Product Time Slots", desc: "Configure scheduled visibility windows across channels and categories" },
      { key: "ai.tools", label: "AI Catalog Upload, Bulk Actions & Assistant", desc: "Use AI menu/invoice extraction, bulk product translation/actions, and AI chat" },
    ],
  },
  {
    group: "Inventory, Stock & Purchases",
    items: [
      { key: "inventory.view", label: "View Stock Ledger, Batches & Expiry Alerts", desc: "Inspect stock on hand, low-stock alerts, batches, and expiry dates" },
      { key: "inventory.adjust", label: "Stock Adjustments, Counts, Opening Stock & Transfers", desc: "Post stock adjustments, cycle counts, opening stock, and branch transfers" },
      { key: "purchases.view", label: "View Suppliers, Purchase Orders & Auto-PO", desc: "Inspect supplier profiles, purchase history, and reorder suggestions" },
      { key: "purchases.manage", label: "Manage Purchases (GRN), Returns & Supplier Payments", desc: "Create suppliers, receive GRNs, record PO payments, and purchase returns" },
    ],
  },
  {
    group: "Orders, Store Display & Delivery Fleet",
    items: [
      { key: "orders.view", label: "View Orders & Store Display", desc: "View online and counter orders, pick-lists, and store display" },
      { key: "orders.manage", label: "Accept, Pack & Transition Orders", desc: "Accept, pack, mark ready, scan pickup QR, or cancel store orders" },
      { key: "orders.delivery", label: "Driver App PWA & Delivery Orders", desc: "Sign in to Driver App PWA (/driver-app), accept online delivery offers, navigate routes, and verify OTP" },
      { key: "delivery.dispatch", label: "Delivery Map & Rider Dispatch", desc: "View live Delivery Map, assign riders to online orders, and manage delivery fleet" },
      { key: "delivery.dashboard", label: "Delivery Partner Dashboard", desc: "See today's assigned, on-road, and completed deliveries metrics" },
      { key: "delivery.chat", label: "Customer Delivery Chat", desc: "Message customers on active deliveries via console or Driver PWA" },
      { key: "delivery.settings", label: "Delivery Partner Preferences & Alerts", desc: "Configure driver vehicle, phone privacy sharing, and push alert preferences" },
    ],
  },
  {
    group: "Online Storefront, Fashion & Marketing",
    items: [
      { key: "storefront.manage", label: "Manage Online Storefront, Banners & Delivery Zones", desc: "Configure storefront theme, collections, banners, shipping, taxes, and customer approvals" },
      { key: "coupons.manage", label: "Manage Promo Coupons & Discounts", desc: "Create, toggle, and delete online and counter promotional coupons" },
      { key: "fashion.manage", label: "Fashion Store & AI Virtual Try-On Settings", desc: "Configure fashion storefront lookbook and AI virtual try-on channel" },
      { key: "marketing.manage", label: "Marketing Campaigns, Segments & Templates", desc: "Run SMS, WhatsApp, and email campaigns and manage customer segments" },
      { key: "loyalty.manage", label: "Loyalty Program & Reward Rules", desc: "Configure points accrual, redemption rules, and loyalty tiers" },
    ],
  },
  {
    group: "Customers & CRM",
    items: [
      { key: "customers.view", label: "Manage Customers, Addresses & Segments", desc: "View, add, edit, import/export customers and manage CRM segments" },
    ],
  },
  {
    group: "Devices, Warehouses & Hardware",
    items: [
      { key: "devices.terminals", label: "Manage POS Terminals & Self-Order Kiosks", desc: "Create, pair, set PINs, and configure POS terminals and kiosk settings" },
      { key: "warehouse.manage", label: "Manage Warehouse Departments & Routing", desc: "Configure warehouse dispatch stations and category/product routing rules" },
      { key: "settings.printer", label: "Configure Printers & Receipt Templates", desc: "Pair thermal printers, print profiles, QR builder, and receipt layouts" },
      { key: "hardware.manage", label: "Hardware Store & Platform Apps Directory", desc: "Order POS hardware devices, submit RMAs, and download client apps" },
    ],
  },
  {
    group: "Team, Branches & Attendance",
    items: [
      { key: "branches.manage", label: "Manage Store Branches & Locations", desc: "Create, edit, or deactivate store branch locations" },
      { key: "staff.view", label: "View Team Members & Role Permissions", desc: "View staff directory and inspect assigned role permissions" },
      { key: "staff.manage", label: "Manage Staff, Roles & Permissions", desc: "Add, edit, suspend, or remove team members and edit role permissions" },
      { key: "staff.attendance", label: "Clock In/Out & View Attendance Logs", desc: "Record shift check-in/out and review store staff attendance records" },
    ],
  },
  {
    group: "Reports, Analytics & Audit",
    items: [
      { key: "reports.view", label: "Access Sales, Profit, Stock & Audit Reports", desc: "View dashboard summaries, P&L, cash flow, GST, stock, and audit reports" },
      { key: "reports.export", label: "Export GST Returns (GSTR-1), Audit Packs & CSVs", desc: "Download GSTR-1 filings, GST audit packs, and bulk data exports" },
    ],
  },
  {
    group: "Store Settings, Hours, Payments & Billing",
    items: [
      { key: "settings.hours", label: "Manage Store Hours & Ordering Availability", desc: "Toggle Open/Closed status, weekly shifts, and closed storefront messages" },
      { key: "settings.manage", label: "General Store Settings, API Keys & Webhooks", desc: "Edit store profile, invoice formatting, regional settings, API keys, and webhooks" },
      { key: "settings.gateways", label: "Configure Payment Gateways & Credentials", desc: "Enable Razorpay, Cashfree, PhonePe, or UPI gateways and update API keys" },
      { key: "integrations.manage", label: "Manage Third-Party Integrations", desc: "Configure WooCommerce, Shopify, WhatsApp Business, Telegram, and sync logs" },
      { key: "settings.billing", label: "Subscription Plan, Upgrades & Invoices", desc: "Change SaaS plans, view usage quotas, settle UTRs, and download plan invoices" },
    ],
  },
];

const GROUP_VISUALS: Record<
  string,
  {
    shortLabel: string;
    chipClass: string;
    Icon: typeof ShoppingCart;
  }
> = {
  "Counter POS & Shift Operations": {
    shortLabel: "Counter POS",
    chipClass: "border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300",
    Icon: ShoppingCart,
  },
  "Products, Catalog & AI Tools": {
    shortLabel: "Catalog & AI",
    chipClass: "border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300",
    Icon: Boxes,
  },
  "Inventory, Stock & Purchases": {
    shortLabel: "Stock & Purchases",
    chipClass: "border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
    Icon: Boxes,
  },
  "Supplier Workspace": {
    shortLabel: "Supplier Portal",
    chipClass: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
    Icon: Truck,
  },
  "Orders, Store Display & Delivery Fleet": {
    shortLabel: "Orders & Delivery",
    chipClass: "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
    Icon: Truck,
  },
  "Online Storefront, Fashion & Marketing": {
    shortLabel: "Storefront & Growth",
    chipClass: "border-pink-200 bg-pink-50 text-pink-600 dark:border-pink-900/60 dark:bg-pink-950/40 dark:text-pink-300",
    Icon: Globe,
  },
  "Customers": {
    shortLabel: "Customers & CRM",
    chipClass: "border-teal-200 bg-teal-50 text-teal-600 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300",
    Icon: Users,
  },
  "Customers & CRM": {
    shortLabel: "Customers & CRM",
    chipClass: "border-teal-200 bg-teal-50 text-teal-600 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-300",
    Icon: Users,
  },
  "Devices, Warehouses & Hardware": {
    shortLabel: "Devices & Hardware",
    chipClass: "border-cyan-200 bg-cyan-50 text-cyan-600 dark:border-cyan-900/60 dark:bg-cyan-950/40 dark:text-cyan-300",
    Icon: Monitor,
  },
  "Team, Branches & Attendance": {
    shortLabel: "Team & Branches",
    chipClass: "border-violet-200 bg-violet-50 text-violet-600 dark:border-violet-900/60 dark:bg-violet-950/40 dark:text-violet-300",
    Icon: Building2,
  },
  "Reports, Analytics & Audit": {
    shortLabel: "Reports & Audit",
    chipClass: "border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
    Icon: FileBarChart,
  },
  "Store Settings, Hours, Payments & Billing": {
    shortLabel: "Settings & Billing",
    chipClass: "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300",
    Icon: SlidersHorizontal,
  },
};

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function getInitials(name: string, email: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  if (parts.length === 1 && parts[0].length >= 2) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (email || "TM").slice(0, 2).toUpperCase();
}

function roleDisplayName(code: string | null | undefined, roleObj?: RoleItem | null): string {
  const c = (code || "cashier").toLowerCase();
  if (c === "warehouse_manager") {
    if (roleObj?.name && roleObj.name.toLowerCase() !== "warehouse_manager") {
      return roleObj.name;
    }
    return "Warehouse Manager";
  }
  if (roleObj?.name) return roleObj.name;
  return c.replace(/_/g, " ");
}

function roleVisualMeta(code: string | null | undefined): {
  desc: string;
  badgeClass: string;
  tileClass: string;
  Icon: typeof Crown;
} {
  const c = (code || "cashier").toLowerCase();
  if (c === "owner") {
    return {
      desc: "Full access across billing, catalog, reports & settings.",
      badgeClass: "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/40 dark:text-purple-300",
      tileClass: "bg-purple-50 text-purple-600 border border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900/60",
      Icon: Crown,
    };
  }
  if (c === "manager") {
    return {
      desc: "Runs daily store operations, stock, purchases & team.",
      badgeClass: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300",
      tileClass: "bg-blue-50 text-blue-600 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/60",
      Icon: Briefcase,
    };
  }
  if (c === "warehouse_manager") {
    return {
      desc: "Scoped to assigned warehouse(s): stock, GRNs, transfers, printers & routed online orders.",
      badgeClass: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300",
      tileClass: "bg-sky-50 text-sky-600 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/60",
      Icon: Warehouse,
    };
  }
  if (c === "delivery") {
    return {
      desc: "Assigned online deliveries, navigation & customer updates.",
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300",
      tileClass: "bg-emerald-50 text-emerald-600 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60",
      Icon: Truck,
    };
  }
  if (c === "cashier") {
    return {
      desc: "POS counter checkout, discounts, returns & shifts.",
      badgeClass: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300",
      tileClass: "bg-amber-50 text-amber-600 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60",
      Icon: ShoppingBag,
    };
  }
  return {
    desc: "Custom role permissions scoped by store administrator.",
    badgeClass: "border-line bg-surface-muted text-ink",
    tileClass: "bg-surface-muted text-muted border border-line",
    Icon: Shield,
  };
}

export function StaffWorkspace({ initialTab = "staff" }: { initialTab?: "staff" | "roles" }) {
  const [activeTab, setActiveTab] = useState<"staff" | "roles">(initialTab);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [allPermissions, setAllPermissions] = useState<string[]>([]);
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroup[]>(PERMISSION_GROUPS);
  const [ceilingRestricted, setCeilingRestricted] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [currentUserPermissions, setCurrentUserPermissions] = useState<string[]>([]);
  const [currentUserIsOwner, setCurrentUserIsOwner] = useState(false);

  const [selectedRoleCode, setSelectedRoleCode] = useState<string>("manager");
  const [roleDraftPerms, setRoleDraftPerms] = useState<string[]>([]);
  const [roleDraftName, setRoleDraftName] = useState<string>("");

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [roleUsageFilter, setRoleUsageFilter] = useState<"all" | "in_use" | "unused">("all");
  const [roleSearch, setRoleSearch] = useState("");
  const setToast = (msg: string | null) => {
    if (msg) notify.success(msg);
  };
  const setError = (msg: string | null) => {
    if (msg) notify.error(msg);
  };
  const [saving, setSaving] = useState(false);

  // Modals
  const [addStaffOpen, setAddStaffOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [addRoleOpen, setAddRoleOpen] = useState(false);
  const [viewingRoleModal, setViewingRoleModal] = useState<RoleItem | null>(null);
  const [editingRoleModal, setEditingRoleModal] = useState<RoleItem | null>(null);

  // Add Staff Form State
  const [createName, setCreateName] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createPhone, setCreatePhone] = useState("");
  const [createRole, setCreateRole] = useState("cashier");
  const [createStoreIds, setCreateStoreIds] = useState<string[]>([]);
  const [createLocSearch, setCreateLocSearch] = useState("");
  const [createLocError, setCreateLocError] = useState<string | null>(null);
  const [createPassword, setCreatePassword] = useState("");
  const [createConfirmPassword, setCreateConfirmPassword] = useState("");
  const [showCreatePwd, setShowCreatePwd] = useState(false);
  const [showCreateConfirmPwd, setShowCreateConfirmPwd] = useState(false);

  // Edit Staff Form State
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editRole, setEditRole] = useState("cashier");
  const [editStoreIds, setEditStoreIds] = useState<string[]>([]);
  const [editLocSearch, setEditLocSearch] = useState("");
  const [editLocError, setEditLocError] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState("active");
  const [editPassword, setEditPassword] = useState("");
  const [editConfirmPassword, setEditConfirmPassword] = useState("");
  const [editPin, setEditPin] = useState("");
  const [showEditPwd, setShowEditPwd] = useState(false);
  const [showEditConfirmPwd, setShowEditConfirmPwd] = useState(false);

  // New Role Form State
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleCode, setNewRoleCode] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadAll() {
    setLoadError(null);
    const [staffRes, rolesRes, meRes, storesRes] = await Promise.all([
      fetch("/api/v1/staff", { credentials: "include", headers: { Accept: "application/json" } }),
      fetch("/api/v1/roles", { credentials: "include", headers: { Accept: "application/json" } }),
      fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
    ]);

    if (staffRes.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (staffRes.status === 403) {
      const errBody = (await staffRes.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      setLoadError(
        errBody?.error?.message ??
          errBody?.message ??
          "You don't have permission to view team members and roles. Contact your store owner if you need access.",
      );
      return;
    }

    if (meRes && meRes.ok) {
      const meBody = (await meRes.json()) as {
        data?: {
          id?: string;
          staff_id?: string;
          email?: string;
          role?: string;
          is_owner?: boolean;
          permissions?: string[];
          user?: { id?: string; email?: string };
        };
      };
      const perms = Array.isArray(meBody.data?.permissions) ? meBody.data.permissions : [];
      setCurrentUserId(meBody.data?.id ?? meBody.data?.staff_id ?? meBody.data?.user?.id ?? null);
      setCurrentUserEmail(meBody.data?.email ?? meBody.data?.user?.email ?? null);
      setCurrentUserPermissions(perms);
      setCurrentUserIsOwner(
        Boolean(meBody.data?.is_owner || meBody.data?.role === "owner" || perms.includes("*")),
      );
    }

    if (storesRes && storesRes.ok) {
      const stBody = (await storesRes.json().catch(() => null)) as {
        data?: { stores?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      } | null;
      const rawStores = Array.isArray(stBody?.data)
        ? stBody.data
        : Array.isArray(stBody?.data?.stores)
          ? stBody.data.stores
          : [];
      setLocations(
        rawStores
          .filter((s) => typeof s.id === "string" && s.id.length > 0)
          .map((s) => ({
            id: String(s.id),
            name: String(s.name ?? "Location"),
            code: typeof s.code === "string" ? s.code : null,
            location_role:
              s.location_role === "warehouse" || s.location_role === "dark_store" ? "warehouse" : "store",
          })),
      );
    }

    if (staffRes.ok) {
      const body = (await staffRes.json()) as { data: StaffMember[] };
      setStaff(body.data ?? []);
    }

    if (rolesRes.ok) {
      const body = (await rolesRes.json()) as {
        data: RoleItem[];
        available_permissions?: string[];
        permission_groups?: PermissionGroup[];
        ceiling_restricted?: boolean;
      };
      const loadedRoles = body.data ?? [];
      setRoles(loadedRoles);
      if (body.permission_groups && body.permission_groups.length > 0) {
        setPermissionGroups(body.permission_groups);
      }
      if (body.available_permissions) setAllPermissions(body.available_permissions);
      setCeilingRestricted(Boolean(body.ceiling_restricted));

      const current =
        loadedRoles.find((r) => r.code === selectedRoleCode) ?? loadedRoles[0];
      if (current) {
        setSelectedRoleCode(current.code);
        setRoleDraftName(current.name);
        setRoleDraftPerms((current.permissions ?? []).filter((k) => k !== "*"));
      }
    }
  }

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "roles") {
        setActiveTab("roles");
      }
      if (params.get("status") === "pending_role") {
        setRoleFilter("__pending_role__");
      }
    }
    void loadAll();
  }, []);

  const totalAvailablePerms = useMemo(() => {
    const set = new Set<string>(allPermissions);
    for (const g of permissionGroups) {
      for (const item of g.items) {
        set.add(item.key);
      }
    }
    return Array.from(set);
  }, [permissionGroups, allPermissions]);

  const canonicalPermSet = useMemo(() => new Set(totalAvailablePerms), [totalAvailablePerms]);

  const countCanonicalPerms = (perms: string[] | undefined): number => {
    if (!perms) return 0;
    return perms.filter((k) => canonicalPermSet.has(k)).length;
  };

  const knownGroupKeys = useMemo(() => {
    const set = new Set<string>();
    for (const g of permissionGroups) {
      for (const item of g.items) set.add(item.key);
    }
    return set;
  }, [permissionGroups]);

  const extraBackendPermissions = useMemo(
    () => allPermissions.filter((k) => k !== "*" && !knownGroupKeys.has(k)),
    [allPermissions, knownGroupKeys],
  );

  const rolesByCode = useMemo(() => {
    const map = new Map<string, RoleItem>();
    for (const r of roles) {
      map.set(r.code, r);
    }
    return map;
  }, [roles]);

  const locationsById = useMemo(() => {
    const map = new Map<string, LocationOption>();
    for (const loc of locations) {
      map.set(loc.id, loc);
    }
    return map;
  }, [locations]);

  const resolveMemberLocations = (member: StaffMember): LocationOption[] => {
    if (Array.isArray(member.assigned_stores) && member.assigned_stores.length > 0) {
      return member.assigned_stores.map((s) => {
        const known = locationsById.get(s.id);
        return {
          id: s.id,
          name: s.name || known?.name || "Location",
          code: s.code ?? known?.code ?? null,
          location_role:
            s.location_role === "warehouse" || s.location_role === "dark_store"
              ? "warehouse"
              : known?.location_role ?? "store",
        };
      });
    }
    if (Array.isArray(member.assigned_store_ids) && member.assigned_store_ids.length > 0) {
      return member.assigned_store_ids.map((id) => {
        const known = locationsById.get(id);
        return (
          known ?? {
            id,
            name: id.slice(0, 8),
            code: null,
            location_role: "store",
          }
        );
      });
    }
    return [];
  };

  const isPendingRole = (m: StaffMember): boolean =>
    !m.role || m.role_assigned === false || m.status_badge === "pending_role";

  const pendingRoleCount = useMemo(() => staff.filter((m) => isPendingRole(m)).length, [staff]);

  const roleCountsOnStaff = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of staff) {
      if (isPendingRole(m)) continue;
      const rc = m.role as string;
      map.set(rc, (map.get(rc) ?? 0) + 1);
    }
    return map;
  }, [staff]);

  const filteredStaff = useMemo(() => {
    return staff.filter((m) => {
      if (roleFilter === "__pending_role__") {
        if (!isPendingRole(m)) return false;
      } else if (roleFilter !== "all") {
        if (isPendingRole(m) || m.role !== roleFilter) return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const assignedNames = resolveMemberLocations(m)
          .map((l) => `${l.name} ${l.code ?? ""}`.toLowerCase())
          .join(" ");
        return (
          m.name.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          (m.employee_code ?? "").toLowerCase().includes(q) ||
          (m.role ?? "").toLowerCase().includes(q) ||
          (m.role ? roleDisplayName(m.role, rolesByCode.get(m.role)).toLowerCase() : "pending role").includes(q) ||
          assignedNames.includes(q)
        );
      }
      return true;
    });
  }, [staff, roleFilter, search, locationsById, rolesByCode]);

  const filteredRoles = useMemo(() => {
    return roles.filter((r) => {
      if (roleUsageFilter === "in_use" && r.staff_count <= 0) return false;
      if (roleUsageFilter === "unused" && r.staff_count > 0) return false;
      if (roleSearch.trim()) {
        const q = roleSearch.toLowerCase();
        return r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q);
      }
      return true;
    });
  }, [roles, roleUsageFilter, roleSearch]);

  const inUseRolesCount = useMemo(() => roles.filter((r) => r.staff_count > 0).length, [roles]);
  const unusedRolesCount = useMemo(() => roles.filter((r) => r.staff_count <= 0).length, [roles]);
  const activeStaffCount = useMemo(() => staff.filter((m) => m.status === "active").length, [staff]);
  const totalAssignedStaff = useMemo(() => roles.reduce((sum, r) => sum + (r.staff_count || 0), 0), [roles]);

  function openAddStaffModal() {
    setCreateName("");
    setCreateEmail("");
    setCreatePhone("");
    setCreateRole(roles.find((r) => r.code === "cashier")?.code ?? roles[0]?.code ?? "cashier");
    setCreateStoreIds([]);
    setCreateLocSearch("");
    setCreateLocError(null);
    setCreatePassword("");
    setCreateConfirmPassword("");
    setShowCreatePwd(false);
    setShowCreateConfirmPwd(false);
    setError(null);
    setAddStaffOpen(true);
  }

  function hasAssignedWarehouse(storeIds: string[]): boolean {
    return storeIds.some((id) => locationsById.get(id)?.location_role === "warehouse");
  }

  async function handleCreateStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCreateLocError(null);
    if (createRole.toLowerCase() === "warehouse_manager" && !hasAssignedWarehouse(createStoreIds)) {
      const msg = "Select at least one Warehouse for a Warehouse Manager before creating this account.";
      setCreateLocError(msg);
      setError(msg);
      return;
    }
    if (createPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (createPassword !== createConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch("/api/v1/staff", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          name: createName.trim(),
          email: createEmail.trim(),
          phone: createPhone.trim() || null,
          password: createPassword,
          role: createRole,
          store_ids: createStoreIds,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
        message?: string;
        errors?: Record<string, string[]>;
      };
      if (!response.ok) {
        const validationFirst = body.errors ? Object.values(body.errors)[0]?.[0] : null;
        setError(validationFirst ?? body.error?.message ?? body.message ?? "Could not add team member.");
        return;
      }
      setToast(`Added ${createName.trim()} (${roleDisplayName(createRole, rolesByCode.get(createRole))}).`);
      setAddStaffOpen(false);
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  function openEditStaff(member: StaffMember) {
    setEditingStaff(member);
    setEditName(member.name);
    setEditEmail(member.email);
    setEditPhone(member.phone || "");
    const defaultAssignRole =
      roles.find((r) => r.code === "cashier")?.code ??
      roles.find((r) => r.code !== "owner")?.code ??
      roles[0]?.code ??
      "cashier";
    setEditRole(member.role ?? defaultAssignRole);
    const preselectedIds =
      Array.isArray(member.assigned_store_ids) && member.assigned_store_ids.length > 0
        ? member.assigned_store_ids
        : Array.isArray(member.assigned_stores) && member.assigned_stores.length > 0
          ? member.assigned_stores.map((s) => s.id)
          : member.hrm_store_id
            ? [member.hrm_store_id]
            : [];
    setEditStoreIds(preselectedIds);
    setEditLocSearch("");
    setEditLocError(null);
    setEditStatus(member.status || "active");
    setEditPassword("");
    setEditConfirmPassword("");
    setEditPin("");
    setShowEditPwd(false);
    setShowEditConfirmPwd(false);
    setError(null);
  }

  async function handleUpdateStaff(e: FormEvent) {
    e.preventDefault();
    if (!editingStaff) return;
    setError(null);
    setEditLocError(null);

    if (editRole.toLowerCase() === "warehouse_manager" && !hasAssignedWarehouse(editStoreIds)) {
      const msg = "Select at least one Warehouse for a Warehouse Manager before saving.";
      setEditLocError(msg);
      setError(msg);
      return;
    }

    if (editPassword.trim()) {
      if (editPassword.length < 8) {
        setError("New password must be at least 8 characters.");
        return;
      }
      if (editPassword !== editConfirmPassword) {
        setError("New passwords do not match.");
        return;
      }
    }
    if (editPin.trim() && !/^\d{4}$/.test(editPin.trim())) {
      setError("POS PIN must be exactly 4 digits.");
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: editName.trim(),
        email: editEmail.trim(),
        phone: editPhone.trim() || null,
        role: editRole,
        status: editStatus,
        store_ids: editStoreIds,
      };
      if (editPassword.trim()) payload.password = editPassword;
      if (editPin.trim()) payload.pin = editPin.trim();

      const response = await fetch(`/api/v1/staff/${editingStaff.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        const validationFirst = errBody?.errors
          ? Object.values(errBody.errors as Record<string, string[]>)[0]?.[0]
          : null;
        setError(
          validationFirst ||
            errBody?.error?.message ||
            errBody?.message ||
            "Could not update team member. Check email uniqueness and password/PIN length.",
        );
        return;
      }
      setToast(`Updated ${editName.trim()} (${roleDisplayName(editRole, rolesByCode.get(editRole))}).`);
      setEditingStaff(null);
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteStaff(member: StaffMember) {
    const confirmed = await confirmAction({
      title: "Remove team member?",
      message: `Remove "${member.name}" from your team?`,
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!confirmed) return;
    setError(null);
    const response = await fetch(`/api/v1/staff/${member.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
    });
    if (response.ok) {
      setToast(`Removed ${member.name}.`);
      await loadAll();
    } else {
      const errBody = await response.json().catch(() => null);
      setError(errBody?.error?.message || errBody?.message || "Could not remove team member.");
    }
  }

  function openEditRoleModal(role: RoleItem) {
    if (role.code === "owner") {
      setViewingRoleModal(role);
      return;
    }
    setSelectedRoleCode(role.code);
    setRoleDraftName(role.name);
    setRoleDraftPerms((role.permissions ?? []).filter((k) => k !== "*"));
    setEditingRoleModal(role);
    setViewingRoleModal(null);
    setError(null);
  }

  async function handleSaveRolePermissions() {
    const targetRole = editingRoleModal ?? rolesByCode.get(selectedRoleCode) ?? null;
    if (!targetRole) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/roles/${targetRole.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          name: roleDraftName.trim() || targetRole.name,
          permissions: roleDraftPerms,
        }),
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        setError(errBody?.error?.message || errBody?.message || "Could not save permissions for this role.");
        return;
      }
      setToast(`Saved granular permissions for "${roleDraftName.trim() || targetRole.name}".`);
      setEditingRoleModal(null);
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateRole(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const code = (newRoleCode || newRoleName)
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_");
      const actorPermSet = new Set(currentUserPermissions);
      const preferredDefaults = ["pos.sell", "catalog.view", "orders.manage"];
      const initialPerms =
        currentUserIsOwner || actorPermSet.has("*")
          ? preferredDefaults.filter((p) => canonicalPermSet.has(p))
          : preferredDefaults.filter((p) => actorPermSet.has(p) && canonicalPermSet.has(p));
      const fallbackPerms =
        initialPerms.length > 0
          ? initialPerms
          : currentUserIsOwner || actorPermSet.has("*")
            ? totalAvailablePerms.slice(0, 1)
            : totalAvailablePerms.filter((p) => actorPermSet.has(p)).slice(0, 1);

      const response = await fetch("/api/v1/roles", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          code,
          name: newRoleName.trim(),
          permissions: fallbackPerms,
        }),
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        const validationFirst = errBody?.errors
          ? Object.values(errBody.errors as Record<string, string[]>)[0]?.[0]
          : null;
        setError(
          validationFirst ||
            errBody?.error?.message ||
            errBody?.message ||
            "Could not create role. Ensure the role code is unique.",
        );
        return;
      }
      const createdBody = (await response.json()) as { data?: RoleItem };
      setToast(`Created role "${newRoleName.trim()}". Configure its permissions now.`);
      setAddRoleOpen(false);
      setNewRoleName("");
      setNewRoleCode("");
      setSelectedRoleCode(code);
      setActiveTab("roles");
      await loadAll();
      if (createdBody.data) {
        openEditRoleModal(createdBody.data);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRole(role: RoleItem) {
    const confirmed = await confirmAction({
      title: "Delete role?",
      message: `Delete role "${role.name}"?`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    setError(null);
    const response = await fetch(`/api/v1/roles/${role.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-XSRF-TOKEN": getCsrfToken(),
      },
    });
    if (response.ok) {
      setToast(`Deleted role "${role.name}".`);
      if (selectedRoleCode === role.code) setSelectedRoleCode("manager");
      await loadAll();
    } else {
      const errBody = await response.json().catch(() => null);
      setError(
        errBody?.error?.message ||
          errBody?.message ||
          "System roles or roles currently assigned to staff cannot be deleted.",
      );
    }
  }

  function togglePerm(key: string) {
    setRoleDraftPerms((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  function isCurrentUser(member: StaffMember): boolean {
    if (currentUserId && member.id === currentUserId) return true;
    if (currentUserEmail && member.email.toLowerCase() === currentUserEmail.toLowerCase()) return true;
    return false;
  }

  function renderLocationAssignmentSection(opts: {
    roleCode: string;
    selectedIds: string[];
    onChangeIds: (next: string[]) => void;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    validationError: string | null;
    onClearError: () => void;
  }) {
    const isWhManager = opts.roleCode.toLowerCase() === "warehouse_manager";
    const warehouses = locations.filter((l) => l.location_role === "warehouse");
    const selectedWhCount = opts.selectedIds.filter(
      (id) => locationsById.get(id)?.location_role === "warehouse",
    ).length;

    const q = opts.searchQuery.trim().toLowerCase();
    const sorted = [...locations]
      .sort((a, b) => {
        if (a.location_role !== b.location_role) {
          return a.location_role === "warehouse" ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      })
      .filter((loc) => {
        if (!q) return true;
        return (
          loc.name.toLowerCase().includes(q) ||
          (loc.code ?? "").toLowerCase().includes(q) ||
          loc.location_role.toLowerCase().includes(q)
        );
      });

    const toggleLocation = (id: string) => {
      opts.onClearError();
      if (opts.selectedIds.includes(id)) {
        opts.onChangeIds(opts.selectedIds.filter((x) => x !== id));
      } else {
        opts.onChangeIds([...opts.selectedIds, id]);
      }
    };

    return (
      <div className="space-y-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Assigned Locations / Warehouses
              </span>
              {isWhManager ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                    selectedWhCount > 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300"
                      : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300"
                  }`}
                >
                  <Warehouse size={10} />
                  {selectedWhCount > 0 ? `${selectedWhCount} warehouse${selectedWhCount === 1 ? "" : "s"} selected` : "Required: ≥1 Warehouse"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-muted">
                  {opts.selectedIds.length === 0 ? "All Locations" : `${opts.selectedIds.length} selected`}
                </span>
              )}
            </div>
            {!isWhManager ? (
              <p className="mt-0.5 text-[11.5px] text-muted">
                Leave unchecked to allow access across all stores &amp; warehouses, or pick specific locations.
              </p>
            ) : null}
          </div>

          {locations.length > 0 ? (
            <div className="flex items-center gap-2 text-[11.5px]">
              {warehouses.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    opts.onClearError();
                    opts.onChangeIds(Array.from(new Set([...opts.selectedIds, ...warehouses.map((w) => w.id)])));
                  }}
                  className="cursor-pointer font-medium text-accent hover:underline"
                >
                  Select all warehouses
                </button>
              ) : null}
              {opts.selectedIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    opts.onClearError();
                    opts.onChangeIds([]);
                  }}
                  className="cursor-pointer font-medium text-muted hover:text-ink"
                >
                  Clear
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {isWhManager ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-[12px] leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Warehouse Managers must be assigned to at least one Warehouse — they will only see inventory, GRNs, transfers, printers, and online orders routed to their assigned warehouse(s).
            </span>
          </div>
        ) : null}

        {locations.length > 3 ? (
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={opts.searchQuery}
              onChange={(e) => opts.onSearchChange(e.target.value)}
              placeholder="Filter stores or warehouses..."
              className="h-9 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-[12.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>
        ) : null}

        {locations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-surface-muted/40 px-3.5 py-4 text-center text-[12px] text-muted">
            No retail stores or warehouses found. Create locations under Branches or Warehouses first.
          </div>
        ) : sorted.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line bg-surface-muted/40 px-3.5 py-3 text-center text-[12px] text-muted">
            No locations match &ldquo;{opts.searchQuery}&rdquo;.
          </div>
        ) : (
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
            {sorted.map((loc) => {
              const checked = opts.selectedIds.includes(loc.id);
              const isWh = loc.location_role === "warehouse";
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => toggleLocation(loc.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    checked
                      ? isWh
                        ? "border-amber-300 bg-amber-50/70 ring-1 ring-amber-300/40 dark:border-amber-700/70 dark:bg-amber-950/40"
                        : "border-accent bg-accent-soft/35 ring-1 ring-accent/20"
                      : isWh && isWhManager
                        ? "border-amber-200/80 bg-amber-50/25 hover:bg-amber-50/60 dark:border-amber-900/50 dark:bg-amber-950/15 dark:hover:bg-amber-950/35"
                        : "border-line bg-surface hover:bg-surface-muted/50"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded border transition ${
                        checked
                          ? "border-accent bg-accent text-accent-ink"
                          : "border-line bg-surface"
                      }`}
                    >
                      {checked ? <Check size={11} /> : null}
                    </span>
                    <span
                      className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${
                        isWh
                          ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                          : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                      }`}
                    >
                      {isWh ? <Warehouse size={13} /> : <Store size={13} />}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-ink">{loc.name}</div>
                      {loc.code ? (
                        <div className="truncate font-mono text-[11px] text-muted">{loc.code}</div>
                      ) : null}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                      isWh
                        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                        : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                    }`}
                  >
                    {isWh ? "Warehouse" : "Retail Store"}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {isWhManager && warehouses.length === 0 ? (
          <p className="text-[11.5px] font-medium text-amber-700 dark:text-amber-300">
            No warehouses exist yet.{" "}
            <Link href="/inventory/warehouses" className="underline hover:opacity-80">
              Create a Warehouse first →
            </Link>
          </p>
        ) : null}

        {opts.validationError ? (
          <p className="text-[12px] font-medium text-rose-600 dark:text-rose-400">{opts.validationError}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header matching Image 7 (Team members) or Image 10 (Permission sets) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            {activeTab === "staff" ? <Users size={21} /> : <ShieldCheck size={21} />}
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">
              {activeTab === "staff" ? "Team members" : "Permissions"}
            </h1>
            <p className="mt-0.5 text-[13px] text-muted">
              {activeTab === "staff"
                ? "Invite people who work at your store and choose what they can access."
                : "Create roles like “Manager” or “Cashier” and assign granular permissions to team members."}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {activeTab === "staff" ? (
                <>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                    <Users size={12} className="text-muted" />
                    {staff.length} {staff.length === 1 ? "member" : "members"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                    <UserCheck size={12} />
                    {activeStaffCount} active
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-muted shadow-2xs">
                    <Shield size={12} />
                    {roles.length} roles
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                    <Shield size={12} className="text-muted" />
                    {roles.length} {roles.length === 1 ? "role" : "roles"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-[12px] font-medium text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/35 dark:text-purple-300">
                    <Users size={12} />
                    {totalAssignedStaff} staff assigned
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Top-Right Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeTab === "staff" ? (
            <>
              <Link
                href="/hrm/employees"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Briefcase size={14} className="text-muted" />
                HRM Directory
              </Link>
              <Link
                href="/staff/roles"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
              >
                <Shield size={14} className="text-muted" />
                Manage permissions
              </Link>
              <button
                type="button"
                onClick={openAddStaffModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus size={15} />
                Add team member
              </button>
            </>
          ) : (
            <>
              <Link
                href="/staff"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
              >
                <Users size={14} className="text-muted" />
                Team members
              </Link>
              <button
                type="button"
                onClick={() => {
                  setNewRoleName("");
                  setNewRoleCode("");
                  setError(null);
                  setAddRoleOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus size={15} />
                Add role
              </button>
            </>
          )}
        </div>
      </div>

      {loadError ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* TAB 1: TEAM MEMBERS LIST (Image 7)                        */}
      {/* ========================================================= */}
      {activeTab === "staff" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          {/* Search + Segmented Role Filter Pills */}
          <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:w-80">
              <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or email..."
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              <button
                type="button"
                onClick={() => setRoleFilter("all")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                  roleFilter === "all"
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                All
                <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                  {staff.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setRoleFilter("__pending_role__")}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                  roleFilter === "__pending_role__"
                    ? "bg-amber-50 text-amber-900 shadow-2xs ring-1 ring-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:ring-amber-700"
                    : pendingRoleCount > 0
                      ? "text-amber-700 hover:bg-amber-50/60 dark:text-amber-300"
                      : "text-muted hover:text-ink"
                }`}
              >
                Pending Role
                <span
                  className={`rounded-md px-1.5 py-0.2 text-[11px] font-semibold ${
                    pendingRoleCount > 0
                      ? "bg-amber-200/80 text-amber-900 dark:bg-amber-900/70 dark:text-amber-200"
                      : "bg-surface-muted text-muted"
                  }`}
                >
                  {pendingRoleCount}
                </span>
              </button>
              {roles.map((r) => {
                const count = roleCountsOnStaff.get(r.code) ?? 0;
                const active = roleFilter === r.code;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setRoleFilter(r.code)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                      active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                    }`}
                  >
                    {roleDisplayName(r.code, r)}
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Member</th>
                  <th className="px-4 py-3">Job</th>
                  <th className="px-4 py-3">Locations</th>
                  <th className="px-4 py-3">Status &amp; PIN</th>
                  <th className="px-4 py-3">Permissions</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {filteredStaff.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-muted">
                      No team members match your search or filter.
                    </td>
                  </tr>
                ) : (
                  filteredStaff.map((member) => {
                    const pendingRole = isPendingRole(member);
                    const roleCode = member.role ?? "";
                    const roleObj = roleCode ? rolesByCode.get(roleCode) : undefined;
                    const meta = roleVisualMeta(roleCode);
                    const RoleIcon = meta.Icon;
                    const isWildcard = Boolean(roleObj?.permissions?.includes("*"));
                    const permCount = isWildcard ? totalAvailablePerms.length : countCanonicalPerms(roleObj?.permissions);
                    const isFull =
                      !pendingRole &&
                      (isWildcard ||
                        (!ceilingRestricted && roleCode === "owner") ||
                        (totalAvailablePerms.length > 0 && permCount >= totalAvailablePerms.length));
                    const isSelf = isCurrentUser(member);
                    const assignedLocs = resolveMemberLocations(member);

                    return (
                      <tr key={member.id} className="transition-colors hover:bg-surface-muted/35">
                        {/* MEMBER */}
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-3">
                            <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-accent-ink shadow-2xs">
                              {getInitials(member.name, member.email)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-semibold text-[14px] text-ink">{member.name}</span>
                                {isSelf ? (
                                  <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                                    You
                                  </span>
                                ) : null}
                              </div>
                              <div className="truncate text-[12.5px] text-muted">
                                {member.email}
                                {member.phone ? (
                                  <span className="ml-1.5 font-mono text-[11.5px] text-muted">
                                    · {member.phone}
                                  </span>
                                ) : null}
                              </div>
                              {member.employee_code ? (
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                                  <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono font-semibold text-accent">
                                    HRM · {member.employee_code}
                                  </span>
                                  {member.department_name ? <span>{member.department_name}</span> : null}
                                  {member.designation_name ? <span>· {member.designation_name}</span> : null}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>

                        {/* JOB */}
                        <td className="px-4 py-4">
                          {pendingRole ? (
                            <StatusBadge status="pending_role" />
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold capitalize ${meta.badgeClass}`}
                            >
                              <RoleIcon size={12} />
                              {roleDisplayName(roleCode, roleObj)}
                            </span>
                          )}
                        </td>

                        {/* LOCATIONS */}
                        <td className="px-4 py-4">
                          {assignedLocs.length === 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2.5 py-0.5 text-[11.5px] font-medium text-muted">
                              <MapPin size={11} />
                              {pendingRole ? "Unassigned" : "All Locations"}
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5 max-w-[240px]">
                              {assignedLocs.map((loc) => {
                                const isWh = loc.location_role === "warehouse";
                                return (
                                  <span
                                    key={loc.id}
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11.5px] font-medium ${
                                      isWh
                                        ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300"
                                        : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300"
                                    }`}
                                    title={isWh ? `Warehouse: ${loc.name}` : `Retail Store: ${loc.name}`}
                                  >
                                    {isWh ? <Warehouse size={11} /> : <Store size={11} />}
                                    <span className="max-w-[140px] truncate">{loc.name}</span>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </td>

                        {/* STATUS & PIN */}
                        <td className="px-4 py-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={member.status || "active"} />
                            {member.has_pin ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted">
                                <Lock size={10} />
                                PIN set
                              </span>
                            ) : null}
                          </div>
                        </td>

                        {/* PERMISSIONS */}
                        <td className="px-4 py-4">
                          {pendingRole ? (
                            <span className="text-[12.5px] italic text-muted">Awaiting role assignment</span>
                          ) : roleObj ? (
                            <button
                              type="button"
                              onClick={() => setViewingRoleModal(roleObj)}
                              className={`text-[13px] font-medium transition hover:underline cursor-pointer ${
                                isFull ? "text-accent" : "text-ink"
                              }`}
                            >
                              {isFull ? "Full access" : `${permCount} permissions`}
                            </button>
                          ) : (
                            <span className="text-[13px] text-muted">Role assigned</span>
                          )}
                        </td>

                        {/* ACTIONS */}
                        <td className="px-5 py-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {pendingRole ? (
                              <button
                                type="button"
                                onClick={() => openEditStaff(member)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-[12px] font-semibold text-white shadow-2xs transition hover:bg-amber-700 cursor-pointer"
                              >
                                <UserCheck size={13} />
                                Assign Role &amp; Access
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditStaff(member)}
                                  className="inline-flex size-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600 transition hover:bg-sky-100 cursor-pointer dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/70"
                                  title="Reset password or PIN"
                                >
                                  <KeyRound size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditStaff(member)}
                                  className="inline-flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent transition hover:opacity-85 cursor-pointer"
                                  title="Edit team member"
                                >
                                  <Pencil size={13} />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => void handleDeleteStaff(member)}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer disabled:cursor-not-allowed disabled:opacity-35 dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                              title={isSelf ? "Cannot delete your own account" : "Remove team member"}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* TAB 2: PERMISSION SETS TABLE (Image 10)                   */}
      {/* ========================================================= */}
      {activeTab === "roles" ? (
        <div className="space-y-4">
          {ceilingRestricted ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-[13px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-200">
              <Info size={16} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
              <span>
                Organization permission governance is active for this store. Only organization-approved permissions are available below.
              </span>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          {/* Search + Segmented Usage Filter */}
          <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:w-80">
              <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="Search roles..."
                className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
              {[
                { key: "all" as const, label: "All", count: roles.length },
                { key: "in_use" as const, label: "In use", count: inUseRolesCount },
                { key: "unused" as const, label: "Unused", count: unusedRolesCount },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setRoleUsageFilter(tab.key)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                    roleUsageFilter === tab.key
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                  <span className="rounded-md bg-surface-muted px-1.5 py-0.2 text-[11px] font-semibold text-muted">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th className="px-5 py-3">Role</th>
                  <th className="px-4 py-3">Access</th>
                  <th className="px-4 py-3">Staff</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {filteredRoles.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-muted">
                      No roles match your search.
                    </td>
                  </tr>
                ) : (
                  filteredRoles.map((role) => {
                    const totalCount = Math.max(1, totalAvailablePerms.length);
                    const isWildcard = Boolean(role.permissions?.includes("*"));
                    const granted = isWildcard ? totalCount : countCanonicalPerms(role.permissions);
                    const pct = isWildcard ? 100 : Math.min(100, Math.round((granted / totalCount) * 100));
                    const isFull = isWildcard || pct >= 100 || (!ceilingRestricted && role.code === "owner");
                    const isOwnerRole = role.code === "owner";
                    const meta = roleVisualMeta(role.code);
                    const RoleIcon = meta.Icon;

                    const activeGroups = permissionGroups.filter((g) =>
                      g.items.some((item) => isWildcard || role.permissions?.includes(item.key)),
                    );

                    return (
                      <tr key={role.id} className="transition-colors hover:bg-surface-muted/35">
                        {/* ROLE */}
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-3">
                            <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${meta.tileClass}`}>
                              <RoleIcon size={18} />
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[14px] text-ink">
                                  {roleDisplayName(role.code, role)}
                                </span>
                                {role.code === "warehouse_manager" ? (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300">
                                    <Warehouse size={10} />
                                    Warehouse-Scoped
                                  </span>
                                ) : null}
                                {role.system ? (
                                  <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-300">
                                    Default
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-md border border-line bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] text-muted">
                                    {role.code}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 text-[12px] text-muted">{meta.desc}</div>
                            </div>
                          </div>
                        </td>

                        {/* ACCESS PROGRESS BAR + MODULE ICON CHIPS */}
                        <td className="px-4 py-4 min-w-[260px]">
                          <div className="max-w-xs space-y-2">
                            <div className="flex items-center justify-between text-[12.5px]">
                              <span className="font-medium text-ink">
                                {isFull ? "Full access" : `${granted} of ${totalCount} permissions`}
                              </span>
                              <span className="font-medium text-muted">{isFull ? "100%" : `${pct}%`}</span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isFull || pct >= 75 ? "bg-emerald-500" : "bg-accent"
                                }`}
                                style={{ width: `${isFull ? 100 : pct}%` }}
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {activeGroups.map((g) => {
                                const vis = GROUP_VISUALS[g.group];
                                const GIcon = vis?.Icon ?? Shield;
                                return (
                                  <span
                                    key={g.group}
                                    title={vis?.shortLabel ?? g.group}
                                    className={`inline-flex size-6 items-center justify-center rounded-md border ${
                                      vis?.chipClass ?? "border-line bg-surface-muted text-muted"
                                    }`}
                                  >
                                    <GIcon size={12} />
                                  </span>
                                );
                              })}
                              {granted > 0 ? (
                                <span className="text-[11px] font-medium text-muted">
                                  {granted} enabled
                                </span>
                              ) : (
                                <span className="text-[11px] text-faint">No permissions enabled</span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* STAFF */}
                        <td className="px-4 py-4">
                          <div className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted">
                            <Users size={14} className="text-faint" />
                            <span>{role.staff_count} staff</span>
                          </div>
                        </td>

                        {/* ACTIONS */}
                        <td className="px-5 py-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingRoleModal(role)}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600 transition hover:bg-sky-100 cursor-pointer dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950/70"
                              title="View permissions"
                            >
                              <Eye size={14} />
                            </button>
                            {isOwnerRole ? (
                              <button
                                type="button"
                                disabled
                                className="inline-flex size-8 items-center justify-center rounded-lg bg-surface-muted text-faint opacity-45 cursor-not-allowed"
                                title="Owner role always retains full permissions"
                              >
                                <Pencil size={13} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditRoleModal(role)}
                                className="inline-flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent transition hover:opacity-85 cursor-pointer"
                                title="Edit role & permissions"
                              >
                                <Pencil size={13} />
                              </button>
                            )}
                            {!role.system ? (
                              <button
                                type="button"
                                onClick={() => void handleDeleteRole(role)}
                                className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                                title="Delete role"
                              >
                                <Trash2 size={13} />
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled
                                className="inline-flex size-8 items-center justify-center rounded-lg bg-surface-muted text-faint opacity-45 cursor-not-allowed"
                                title="System default role cannot be deleted"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* MODAL: ADD TEAM MEMBER (Images 8 & 9 aesthetic)           */}
      {/* ========================================================= */}
      {addStaffOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Users size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Add team member</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Create a staff login and pick their job role and access level.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddStaffOpen(false)}
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted text-muted transition hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateStaff} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* IDENTITY */}
                <div className="space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Identity</div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Login email *</label>
                      <input
                        required
                        type="email"
                        value={createEmail}
                        onChange={(e) => setCreateEmail(e.target.value)}
                        placeholder="staff@store.com"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Display name *</label>
                      <input
                        required
                        value={createName}
                        onChange={(e) => setCreateName(e.target.value)}
                        placeholder="e.g. Priya Sharma"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">
                      Phone Number <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <div className="relative">
                      <Phone size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                      <input
                        type="tel"
                        inputMode="tel"
                        value={createPhone}
                        onChange={(e) => setCreatePhone(e.target.value)}
                        placeholder="e.g. 9876543210 or +919876543210"
                        className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                    <p className="mt-1 text-[11.5px] text-muted">
                      Enables Mobile + OTP login for Store Staff QR Check-In and the Driver Companion App.
                    </p>
                  </div>
                </div>

                {/* JOB 2x2 RADIO CARDS */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Job</div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {roles.filter((r) => r.code !== "owner").map((r) => {
                      const selected = createRole === r.code;
                      const meta = roleVisualMeta(r.code);
                      const RIcon = meta.Icon;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setCreateRole(r.code);
                            setCreateLocError(null);
                          }}
                          className={`flex items-start justify-between gap-2.5 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                            selected
                              ? "border-accent bg-accent-soft/35 ring-1 ring-accent/20"
                              : "border-line bg-surface hover:bg-surface-muted/45"
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${meta.tileClass}`}>
                              <RIcon size={16} />
                            </div>
                            <div>
                              <div className="text-[13.5px] font-semibold text-ink">
                                {roleDisplayName(r.code, r)}
                              </div>
                              <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{meta.desc}</div>
                            </div>
                          </div>
                          <span
                            className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border ${
                              selected ? "border-accent" : "border-line"
                            }`}
                          >
                            {selected ? <span className="size-2 rounded-full bg-accent" /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ASSIGNED LOCATIONS / WAREHOUSES */}
                {renderLocationAssignmentSection({
                  roleCode: createRole,
                  selectedIds: createStoreIds,
                  onChangeIds: setCreateStoreIds,
                  searchQuery: createLocSearch,
                  onSearchChange: setCreateLocSearch,
                  validationError: createLocError,
                  onClearError: () => setCreateLocError(null),
                })}

                {/* PASSWORD */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Password</div>
                    <p className="mt-0.5 text-[12px] text-muted">Minimum 8 characters required for first sign-in.</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Password *</label>
                      <div className="relative">
                        <input
                          required
                          minLength={8}
                          type={showCreatePwd ? "text" : "password"}
                          value={createPassword}
                          onChange={(e) => setCreatePassword(e.target.value)}
                          placeholder="Enter password"
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-10 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCreatePwd((p) => !p)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          tabIndex={-1}
                        >
                          {showCreatePwd ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Confirm password *</label>
                      <div className="relative">
                        <input
                          required
                          minLength={8}
                          type={showCreateConfirmPwd ? "text" : "password"}
                          value={createConfirmPassword}
                          onChange={(e) => setCreateConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-10 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCreateConfirmPwd((p) => !p)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          tabIndex={-1}
                        >
                          {showCreateConfirmPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-line bg-surface-muted/35 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setAddStaffOpen(false)}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer disabled:opacity-60"
                >
                  {saving ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                  {saving ? "Creating..." : "Create member"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* MODAL: EDIT TEAM MEMBER (Images 8 & 9)                    */}
      {/* ========================================================= */}
      {editingStaff ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <Pencil size={17} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    {isPendingRole(editingStaff) ? `Assign Role & Access · ${editingStaff.name}` : `Edit ${editingStaff.name}`}
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {isPendingRole(editingStaff)
                      ? "Choose a role, branch/warehouse scope, optional initial login password, and 4-digit POS PIN."
                      : "Update job, status, POS PIN, and password credentials."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted text-muted transition hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleUpdateStaff} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {/* Member Summary Card */}
                {(() => {
                  const meta = roleVisualMeta(editRole);
                  const RIcon = meta.Icon;
                  return (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-muted/30 p-3.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-accent-ink">
                          {getInitials(editName, editEmail)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold text-ink">{editName || editingStaff.name}</div>
                          <div className="truncate text-[12px] text-muted">{editEmail || editingStaff.email}</div>
                        </div>
                      </div>
                      <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold capitalize ${meta.badgeClass}`}>
                        <RIcon size={12} />
                        {roleDisplayName(editRole, rolesByCode.get(editRole))}
                      </span>
                    </div>
                  );
                })()}

                {/* IDENTITY */}
                <div className="space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Identity</div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Login email</label>
                      <input
                        required
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Display name</label>
                      <input
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[13px] font-medium text-ink">
                      Phone Number <span className="font-normal text-muted">(optional)</span>
                    </label>
                    <div className="relative">
                      <Phone size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                      <input
                        type="tel"
                        inputMode="tel"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="e.g. 9876543210 or +919876543210"
                        className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                    <p className="mt-1 text-[11.5px] text-muted">
                      Used for Mobile + OTP sign-in across Store Staff QR Check-In and the Driver App.
                    </p>
                  </div>
                </div>

                {/* JOB 2x2 RADIO CARDS */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Job</div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {roles.filter((r) => r.code !== "owner" || r.code === editRole).map((r) => {
                      const selected = editRole === r.code;
                      const meta = roleVisualMeta(r.code);
                      const RIcon = meta.Icon;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setEditRole(r.code);
                            setEditLocError(null);
                          }}
                          className={`flex items-start justify-between gap-2.5 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                            selected
                              ? "border-accent bg-accent-soft/35 ring-1 ring-accent/20"
                              : "border-line bg-surface hover:bg-surface-muted/45"
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${meta.tileClass}`}>
                              <RIcon size={16} />
                            </div>
                            <div>
                              <div className="text-[13.5px] font-semibold text-ink">
                                {roleDisplayName(r.code, r)}
                              </div>
                              <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{meta.desc}</div>
                            </div>
                          </div>
                          <span
                            className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border ${
                              selected ? "border-accent" : "border-line"
                            }`}
                          >
                            {selected ? <span className="size-2 rounded-full bg-accent" /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* ASSIGNED LOCATIONS / WAREHOUSES */}
                {renderLocationAssignmentSection({
                  roleCode: editRole,
                  selectedIds: editStoreIds,
                  onChangeIds: setEditStoreIds,
                  searchQuery: editLocSearch,
                  onSearchChange: setEditLocSearch,
                  validationError: editLocError,
                  onClearError: () => setEditLocError(null),
                })}

                {/* ACCOUNT & POS ACCESS */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Account &amp; POS access
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Account status</label>
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      >
                        <option value="active">Active (Can sign in)</option>
                        <option value="suspended">Suspended (Login blocked)</option>
                        <option value="disabled">Disabled (Account deactivated)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">POS 4-digit PIN</label>
                      <input
                        maxLength={4}
                        value={editPin}
                        onChange={(e) => setEditPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                        placeholder={editingStaff.has_pin ? "•••• (leave blank to keep)" : "Optional 4-digit PIN"}
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-mono text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                      />
                    </div>
                  </div>
                </div>

                {/* APP PERMISSIONS PREVIEW (Image 9) */}
                {(() => {
                  const assignedRoleObj = rolesByCode.get(editRole);
                  return (
                    <div className="space-y-2 border-t border-line pt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          App permissions
                        </span>
                        <span className="text-[12px] text-muted">
                          {assignedRoleObj
                            ? assignedRoleObj.permissions.includes("*")
                              ? "Full access"
                              : `${countCanonicalPerms(assignedRoleObj.permissions)} enabled`
                            : ""}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent-soft/25 p-3.5">
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink">
                            <Check size={12} />
                          </span>
                          <div>
                            <div className="text-[13.5px] font-semibold text-ink">
                              {roleDisplayName(editRole, assignedRoleObj)}
                            </div>
                            <div className="text-[12px] text-muted">
                              Permissions come from this role preset.
                            </div>
                          </div>
                        </div>
                        {assignedRoleObj ? (
                          <button
                            type="button"
                            onClick={() => setViewingRoleModal(assignedRoleObj)}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
                          >
                            <Eye size={12} />
                            Inspect
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })()}

                {/* PASSWORD (Image 9) */}
                <div className="space-y-3 border-t border-line pt-4">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Password</div>
                    <p className="mt-0.5 text-[12px] text-muted">Leave blank to keep the current password.</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">New password</label>
                      <div className="relative">
                        <input
                          type={showEditPwd ? "text" : "password"}
                          value={editPassword}
                          onChange={(e) => setEditPassword(e.target.value)}
                          placeholder="Enter new password"
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-10 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPwd((p) => !p)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          tabIndex={-1}
                        >
                          {showEditPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[13px] font-medium text-ink">Confirm new password</label>
                      <div className="relative">
                        <input
                          type={showEditConfirmPwd ? "text" : "password"}
                          value={editConfirmPassword}
                          onChange={(e) => setEditConfirmPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="h-10 w-full rounded-xl border border-line bg-surface pl-3.5 pr-10 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditConfirmPwd((p) => !p)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                          tabIndex={-1}
                        >
                          {showEditConfirmPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 border-t border-line bg-surface-muted/35 px-6 py-4">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer disabled:opacity-60"
                >
                  {saving ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                  {saving ? "Saving..." : isPendingRole(editingStaff) ? "Assign Role & Activate" : "Update"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* MODAL: VIEW ROLE PERMISSIONS (Image 11)                   */}
      {/* ========================================================= */}
      {viewingRoleModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${roleVisualMeta(viewingRoleModal.code).tileClass}`}>
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    {viewingRoleModal.name} — permissions
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {viewingRoleModal.permissions.includes("*")
                      ? totalAvailablePerms.length
                      : countCanonicalPerms(viewingRoleModal.permissions)}{" "}
                    of {totalAvailablePerms.length} permissions enabled
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingRoleModal(null)}
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted text-muted transition hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {permissionGroups.map((group) => {
                const vis = GROUP_VISUALS[group.group];
                const GIcon = vis?.Icon ?? Shield;
                const isWildcard = viewingRoleModal.permissions.includes("*");
                const enabledInGroup = group.items.filter(
                  (i) => isWildcard || viewingRoleModal.permissions.includes(i.key),
                );
                return (
                  <div key={group.group} className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex size-6 items-center justify-center rounded-md border ${
                          vis?.chipClass ?? "border-line bg-surface-muted text-muted"
                        }`}
                      >
                        <GIcon size={12} />
                      </span>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                        {vis?.shortLabel ?? group.group}
                      </span>
                      <span className="text-[11px] font-semibold text-faint">
                        {enabledInGroup.length}/{group.items.length}
                      </span>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      {group.items.map((item) => {
                        const granted = isWildcard || viewingRoleModal.permissions.includes(item.key);
                        return (
                          <div
                            key={item.key}
                            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[13px] ${
                              granted
                                ? "border-line bg-surface text-ink"
                                : "border-line/60 bg-surface-muted/35 text-faint"
                            }`}
                          >
                            {granted ? (
                              <Check size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <X size={14} className="shrink-0 text-faint" />
                            )}
                            <span className="truncate font-medium">{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={`grid gap-3 border-t border-line bg-surface-muted/35 px-6 py-4 ${viewingRoleModal.code === "owner" ? "grid-cols-1" : "grid-cols-2"}`}>
              <button
                type="button"
                onClick={() => setViewingRoleModal(null)}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                Close
              </button>
              {viewingRoleModal.code !== "owner" ? (
                <button
                  type="button"
                  onClick={() => openEditRoleModal(viewingRoleModal)}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                >
                  <Pencil size={14} />
                  Edit role
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* MODAL: EDIT ROLE & GRANULAR PERMISSIONS                   */}
      {/* ========================================================= */}
      {editingRoleModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <div className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${roleVisualMeta(editingRoleModal.code).tileClass}`}>
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    Edit {editingRoleModal.name} permissions
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    {countCanonicalPerms(roleDraftPerms)} of {totalAvailablePerms.length} permissions selected
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingRoleModal(null)}
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted text-muted transition hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Role Display Name + Bulk Select */}
              <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-muted/35 p-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="flex-1">
                  <label className="mb-1.5 block text-[12.5px] font-medium text-ink">Role name</label>
                  <input
                    value={roleDraftName}
                    onChange={(e) => setRoleDraftName(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRoleDraftPerms(totalAvailablePerms)}
                    className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => setRoleDraftPerms([])}
                    className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-3.5 text-[12.5px] font-medium text-muted transition hover:text-ink cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              </div>

              {permissionGroups.map((group) => {
                const vis = GROUP_VISUALS[group.group];
                const GIcon = vis?.Icon ?? Shield;
                return (
                  <div key={group.group} className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex size-6 items-center justify-center rounded-md border ${
                            vis?.chipClass ?? "border-line bg-surface-muted text-muted"
                          }`}
                        >
                          <GIcon size={12} />
                        </span>
                        <span className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                          {group.group}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const groupKeys = group.items.map((i) => i.key);
                          const allChecked = groupKeys.every((k) => roleDraftPerms.includes(k));
                          if (allChecked) {
                            setRoleDraftPerms((prev) => prev.filter((k) => !groupKeys.includes(k)));
                          } else {
                            setRoleDraftPerms((prev) => Array.from(new Set([...prev, ...groupKeys])));
                          }
                        }}
                        className="text-[12px] font-medium text-accent hover:underline cursor-pointer"
                      >
                        {group.items.every((i) => roleDraftPerms.includes(i.key)) ? "Uncheck group" : "Check group"}
                      </button>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {group.items.map((item) => {
                        const checked = roleDraftPerms.includes(item.key);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => togglePerm(item.key)}
                            className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                              checked
                                ? "border-accent bg-accent-soft/30"
                                : "border-line bg-surface hover:bg-surface-muted/45"
                            }`}
                          >
                            <span
                              className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition ${
                                checked
                                  ? "border-accent bg-accent text-accent-ink"
                                  : "border-line bg-surface"
                              }`}
                            >
                              {checked ? <Check size={11} /> : null}
                            </span>
                            <div>
                              <div className="text-[13px] font-semibold text-ink">{item.label}</div>
                              <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{item.desc}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {extraBackendPermissions.length > 0 ? (
                <div className="space-y-2.5 border-t border-line pt-4">
                  <div className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                    Additional permissions
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {extraBackendPermissions.map((key) => {
                      const checked = roleDraftPerms.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => togglePerm(key)}
                          className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-[12.5px] transition cursor-pointer ${
                            checked ? "border-accent bg-accent-soft/30 text-ink" : "border-line bg-surface text-muted"
                          }`}
                        >
                          <span
                            className={`flex size-4 shrink-0 items-center justify-center rounded border ${
                              checked ? "border-accent bg-accent text-accent-ink" : "border-line"
                            }`}
                          >
                            {checked ? <Check size={11} /> : null}
                          </span>
                          <span className="font-mono">{key}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-line bg-surface-muted/35 px-6 py-4">
              <button
                type="button"
                onClick={() => setEditingRoleModal(null)}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveRolePermissions()}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer disabled:opacity-60"
              >
                {saving ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                {saving ? "Saving..." : "Save permissions"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ========================================================= */}
      {/* MODAL: CREATE CUSTOM ROLE                                 */}
      {/* ========================================================= */}
      {addRoleOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <ShieldCheck size={18} />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Create custom role</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Add a custom role preset and configure permissions next.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddRoleOpen(false)}
                className="inline-flex size-8 items-center justify-center rounded-full bg-surface-muted text-muted transition hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateRole} className="space-y-4 px-6 py-5">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">Role name *</label>
                <input
                  required
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="e.g. Shift Supervisor"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-ink">
                  Role code <span className="font-normal text-muted">(optional)</span>
                </label>
                <input
                  value={newRoleCode}
                  onChange={(e) => setNewRoleCode(e.target.value)}
                  placeholder="shift_supervisor"
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setAddRoleOpen(false)}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer disabled:opacity-60"
                >
                  {saving ? <RefreshCw size={14} className="animate-spin" /> : <Plus size={14} />}
                  {saving ? "Creating..." : "Create role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

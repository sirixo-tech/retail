import type { NavGroup, NavItem } from "@selfx/ui";
import {
  Activity,
  Award,
  BarChart3,
  Boxes,
  Briefcase,
  Building2,
  Clock,
  Cpu,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Truck,
  UserCog,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

export interface SidebarLayoutGroup {
  id: string;
  label: string;
  items: string[];
}

export interface SidebarLayoutConfig {
  show_headings: boolean;
  groups: SidebarLayoutGroup[];
  hidden_items: string[];
}

export interface CanonicalSidebarItemMeta {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  defaultGroupId: string;
  moduleKey: string | null;
  leafFeatureKey?: string;
  childCount: number;
  isCore: boolean;
}

export const SIDEBAR_LAYOUT_UPDATED_EVENT = "selfx:sidebar-layout-updated";

export const CORE_LOCKED_SIDEBAR_HREFS = ["/", "/settings"] as const;
export const CORE_LOCKED_SIDEBAR_SET: ReadonlySet<string> = new Set(CORE_LOCKED_SIDEBAR_HREFS);

export const MAX_SIDEBAR_GROUPS = 12;
export const MAX_GROUP_LABEL_LENGTH = 40;

export const CANONICAL_SIDEBAR_ITEMS: readonly CanonicalSidebarItemMeta[] = [
  {
    href: "/",
    label: "Dashboard",
    description: "Store KPIs, sales snapshot, and workspace home",
    icon: LayoutDashboard,
    defaultGroupId: "main",
    moduleKey: null,
    childCount: 0,
    isCore: true,
  },
  {
    href: "/orders",
    label: "Orders",
    description: "All orders, Store Display (SDS), and returns",
    icon: ShoppingBag,
    defaultGroupId: "sales",
    moduleKey: "orders",
    childCount: 3,
    isCore: false,
  },
  {
    href: "/pos-terminals",
    label: "POS",
    description: "Counter register, paired terminals, and offline sync",
    icon: ShoppingCart,
    defaultGroupId: "sales",
    moduleKey: "pos",
    childCount: 3,
    isCore: false,
  },
  {
    href: "/online-store",
    label: "Online Store",
    description: "Storefront, banners, delivery slots, coupons, and reviews",
    icon: Globe,
    defaultGroupId: "sales",
    moduleKey: "online_store",
    childCount: 14,
    isCore: false,
  },
  {
    href: "/fleet",
    label: "Fleet",
    description: "Delivery riders, dispatch desk, and live telematics",
    icon: Truck,
    defaultGroupId: "sales",
    moduleKey: "delivery",
    leafFeatureKey: "fleet.telematics",
    childCount: 0,
    isCore: false,
  },
  {
    href: "/products",
    label: "Products",
    description: "Catalog, categories, price lists, labels, and AI tools",
    icon: Boxes,
    defaultGroupId: "catalog",
    moduleKey: "products",
    childCount: 17,
    isCore: false,
  },
  {
    href: "/inventory",
    label: "Inventory",
    description: "Warehouses, stock transfers, bins, POs, and suppliers",
    icon: Warehouse,
    defaultGroupId: "catalog",
    moduleKey: "inventory",
    childCount: 13,
    isCore: false,
  },
  {
    href: "/customers",
    label: "Customers",
    description: "Customer CRM, imports, portal, and deletion requests",
    icon: Users,
    defaultGroupId: "growth",
    moduleKey: "customers",
    childCount: 5,
    isCore: false,
  },
  {
    href: "/loyalty",
    label: "Loyalty",
    description: "Rewards overview, members, ledger, and earning rules",
    icon: Award,
    defaultGroupId: "growth",
    moduleKey: "loyalty",
    leafFeatureKey: "loyalty.program",
    childCount: 4,
    isCore: false,
  },
  {
    href: "/marketing",
    label: "Marketing",
    description: "Campaigns, push notifications, segments, and templates",
    icon: Megaphone,
    defaultGroupId: "growth",
    moduleKey: "marketing",
    childCount: 9,
    isCore: false,
  },
  {
    href: "/franchises",
    label: "Franchise",
    description: "Franchise outlets, royalties, and Franchise Portal",
    icon: Building2,
    defaultGroupId: "growth",
    moduleKey: "franchise",
    childCount: 2,
    isCore: false,
  },
  {
    href: "/branches",
    label: "Team",
    description: "Branches, staff directory, and role permissions",
    icon: UserCog,
    defaultGroupId: "team",
    moduleKey: "branches",
    childCount: 3,
    isCore: false,
  },
  {
    href: "/hrm/company",
    label: "HRM",
    description: "Departments, shifts, attendance, payroll, and staff QR",
    icon: Briefcase,
    defaultGroupId: "team",
    moduleKey: "hrm",
    childCount: 11,
    isCore: false,
  },
  {
    href: "/attendance",
    label: "Self Attendance",
    description: "Quick shift check-in for staff without full HRM access",
    icon: Clock,
    defaultGroupId: "team",
    moduleKey: "hrm",
    leafFeatureKey: "hrm.self_attendance",
    childCount: 0,
    isCore: false,
  },
  {
    href: "/printers",
    label: "Devices",
    description: "Thermal printers, kiosks, QR builder, apps, and hardware",
    icon: Cpu,
    defaultGroupId: "system",
    moduleKey: "devices",
    childCount: 6,
    isCore: false,
  },
  {
    href: "/reports",
    label: "Reports",
    description: "Sales, P&L, cash flow, GST export, and AI reports",
    icon: BarChart3,
    defaultGroupId: "system",
    moduleKey: "reports",
    childCount: 18,
    isCore: false,
  },
  {
    href: "/activity",
    label: "Activity",
    description: "Workspace audit log across sales, stock, and team",
    icon: Activity,
    defaultGroupId: "system",
    moduleKey: "activity",
    childCount: 0,
    isCore: false,
  },
  {
    href: "/settings",
    label: "Settings",
    description: "Store profile, hours, navigation, localization, and billing",
    icon: Settings,
    defaultGroupId: "system",
    moduleKey: null,
    childCount: 8,
    isCore: true,
  },
  {
    href: "/support",
    label: "Support",
    description: "Customer tickets and platform escalation desk",
    icon: LifeBuoy,
    defaultGroupId: "system",
    moduleKey: "support",
    childCount: 0,
    isCore: false,
  },
] as const;

export const SIDEBAR_ITEM_META_BY_HREF: Readonly<Record<string, CanonicalSidebarItemMeta>> =
  Object.fromEntries(CANONICAL_SIDEBAR_ITEMS.map((item) => [item.href, item]));

export const DEFAULT_SIDEBAR_LAYOUT: SidebarLayoutConfig = {
  show_headings: true,
  groups: [
    { id: "main", label: "Main", items: ["/"] },
    { id: "sales", label: "Sales", items: ["/orders", "/pos-terminals", "/online-store", "/fleet"] },
    { id: "catalog", label: "Catalog", items: ["/products", "/inventory"] },
    { id: "growth", label: "Growth", items: ["/customers", "/loyalty", "/marketing", "/franchises"] },
    { id: "team", label: "Team", items: ["/branches", "/hrm/company", "/attendance"] },
    { id: "system", label: "System", items: ["/printers", "/reports", "/activity", "/settings", "/support"] },
  ],
  hidden_items: [],
};

/**
 * Canonical mapping from every toggleable console route href to its Super Admin
 * granular feature flag key (`BusinessFeatures::effectiveForTenant()`).
 */
export const SIDEBAR_FEATURE_BY_HREF: Readonly<Record<string, string>> = {
  // Orders
  "/store-display": "orders.store_display",
  "/returns": "orders.returns",

  // POS
  "/pos-terminals": "pos.terminals",
  "/pos/offline-sales": "pos.offline_sales",

  // Online Store
  "/online-store/delivery-slots": "online_store.delivery_slots",
  "/online-store/delivery-map": "online_store.delivery_map",
  "/driver-app": "online_store.driver_app",
  "/online-store/collections": "online_store.collections",
  "/online-store/banners": "online_store.banners",
  "/online-store/coupons": "online_store.coupons",
  "/online-store/promotions": "online_store.promotions",
  "/online-store/gift-cards": "online_store.gift_cards",
  "/online-store/reviews": "online_store.reviews",
  "/online-store/help-faqs": "online_store.faqs",
  "/online-store/subscribers": "online_store.subscribers",

  // Products
  "/products/catalog": "products.shared_catalog",
  "/products/price-lists": "products.price_lists",
  "/products/size-guides": "products.size_guides",
  "/time-slots": "products.time_slots",
  "/popular-items": "products.popular_items",
  "/products/labels": "products.barcode_labels",
  "/barcode-generator": "products.barcode_labels",
  "/products/import": "products.bulk_import",
  "/ai-upload": "products.ai_upload",
  "/ai-bulk-actions": "products.ai_bulk",

  // Inventory & Supply Chain
  "/inventory/warehouses": "inventory.warehouses",
  "/warehouse": "inventory.warehouses",
  "/inventory/transfers": "inventory.transfers",
  "/inventory/counts": "inventory.cycle_counts",
  "/inventory/bins": "inventory.bins",
  "/inventory/expiry": "inventory.expiry",
  "/inventory/damages": "inventory.damages",
  "/purchases/damages": "inventory.damages",
  "/inventory/purchase-orders": "inventory.purchase_orders",
  "/purchases": "inventory.purchase_orders",
  "/inventory/suppliers": "inventory.suppliers",
  "/suppliers": "inventory.suppliers",
  "/products/opening": "inventory.opening_stock",

  // Customers & Growth
  "/customer-portal": "customers.portal",
  "/customers/deletion-requests": "customers.deletion_requests",
  "/loyalty": "loyalty.program",
  "/loyalty/members": "loyalty.program",
  "/loyalty/ledger": "loyalty.program",
  "/loyalty/rules": "loyalty.program",
  "/marketing/campaigns": "marketing.campaigns",
  "/marketing/push": "marketing.push",
  "/marketing/segments": "marketing.segments",
  "/marketing/sms-templates": "marketing.templates",
  "/marketing/whatsapp-templates": "marketing.templates",
  "/marketing/email-templates": "marketing.templates",
  "/franchise-portal": "franchise.portal",

  // Team & HRM
  "/branches": "team.branches",
  "/staff/roles": "team.roles",
  "/hrm/attendance": "hrm.attendance",
  "/hrm/leave-request": "hrm.leaves",
  "/hrm/payroll": "hrm.payroll",
  "/hrm/contracts": "hrm.contracts",
  "/hrm/staff-qr": "hrm.staff_qr",
  "/attendance": "hrm.self_attendance",

  // Devices & Fleet
  "/printers": "devices.printers",
  "/printer-setup": "devices.printers",
  "/kiosks": "devices.kiosks",
  "/qr-builder": "devices.qr_builder",
  "/apps": "devices.apps",
  "/hardware-store": "devices.hardware_store",
  "/fleet": "fleet.telematics",

  // Reports & Settings
  "/reports/ai": "reports.ai",
  "/reports/profit-loss": "reports.profit_loss",
  "/reports/cash-flow": "reports.cash_flow",
  "/reports/gst": "reports.gst_export",
  "/settings/whitelabel": "settings.custom_domain",
  "/settings/localization": "settings.localization",
};

const SORTED_SIDEBAR_FEATURE_HREFS = Object.keys(SIDEBAR_FEATURE_BY_HREF).sort(
  (a, b) => b.length - a.length,
);

export function featureKeyForHref(href: string): string | null {
  const clean = (href.split("?")[0] || "/").replace(/\/+$/, "") || "/";
  if (SIDEBAR_FEATURE_BY_HREF[clean]) return SIDEBAR_FEATURE_BY_HREF[clean];
  for (const prefix of SORTED_SIDEBAR_FEATURE_HREFS) {
    if (clean.startsWith(prefix + "/")) {
      return SIDEBAR_FEATURE_BY_HREF[prefix];
    }
  }
  return null;
}

export function sanitizeSectionLabel(raw: string): string {
  return raw
    .replace(/&/g, " ")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_GROUP_LABEL_LENGTH);
}

export function slugifySectionId(label: string, existingIds: ReadonlySet<string>): string {
  const baseRaw = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const base = baseRaw || "section";
  if (!existingIds.has(base)) return base;

  let suffix = 2;
  while (true) {
    const tail = `-${suffix}`;
    const candidate = `${base.slice(0, 48 - tail.length)}${tail}`;
    if (!existingIds.has(candidate)) return candidate;
    suffix += 1;
  }
}

export function cloneSidebarLayout(layout: SidebarLayoutConfig): SidebarLayoutConfig {
  return {
    show_headings: Boolean(layout.show_headings),
    groups: layout.groups.map((g) => ({
      id: g.id,
      label: g.label,
      items: [...g.items],
    })),
    hidden_items: [...layout.hidden_items],
  };
}

export function normalizeClientSidebarLayout(
  raw: Partial<SidebarLayoutConfig> | null | undefined,
): SidebarLayoutConfig {
  if (!raw || typeof raw !== "object") {
    return cloneSidebarLayout(DEFAULT_SIDEBAR_LAYOUT);
  }

  const showHeadings = typeof raw.show_headings === "boolean" ? raw.show_headings : true;
  const knownSet = new Set(CANONICAL_SIDEBAR_ITEMS.map((item) => item.href));

  const seenGroupIds = new Set<string>();
  const seenItems = new Set<string>();
  const groups: SidebarLayoutGroup[] = [];

  const rawGroups = Array.isArray(raw.groups) ? raw.groups.slice(0, MAX_SIDEBAR_GROUPS) : [];
  for (let idx = 0; idx < rawGroups.length; idx += 1) {
    const g = rawGroups[idx];
    if (!g || typeof g !== "object") continue;
    const label = sanitizeSectionLabel(typeof g.label === "string" ? g.label : "") || `Section ${idx + 1}`;
    const rawId = typeof g.id === "string" ? g.id.trim().toLowerCase() : "";
    const id = slugifySectionId(rawId || label, seenGroupIds);
    seenGroupIds.add(id);

    const items: string[] = [];
    if (Array.isArray(g.items)) {
      for (const candidate of g.items) {
        if (typeof candidate !== "string") continue;
        const href = candidate.trim();
        if (!knownSet.has(href) || seenItems.has(href)) continue;
        seenItems.add(href);
        items.push(href);
      }
    }

    groups.push({ id, label, items });
  }

  if (groups.length === 0) {
    return {
      show_headings: showHeadings,
      groups: DEFAULT_SIDEBAR_LAYOUT.groups.map((g) => ({ ...g, items: [...g.items] })),
      hidden_items: normalizeHiddenItems(raw.hidden_items, knownSet),
    };
  }

  // Forward-compatibility: ensure every known platform item lives in a group.
  const groupIndexById = new Map(groups.map((g, i) => [g.id, i]));
  for (const item of CANONICAL_SIDEBAR_ITEMS) {
    if (seenItems.has(item.href)) continue;
    const defaultIdx = groupIndexById.get(item.defaultGroupId);
    const targetIdx =
      defaultIdx !== undefined ? defaultIdx : item.href === "/" ? 0 : groups.length - 1;
    groups[targetIdx].items.push(item.href);
    seenItems.add(item.href);
  }

  return {
    show_headings: showHeadings,
    groups,
    hidden_items: normalizeHiddenItems(raw.hidden_items, knownSet),
  };
}

function normalizeHiddenItems(rawHidden: unknown, knownSet: ReadonlySet<string>): string[] {
  if (!Array.isArray(rawHidden)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of rawHidden) {
    if (typeof candidate !== "string") continue;
    const href = candidate.trim();
    if (!knownSet.has(href) || CORE_LOCKED_SIDEBAR_SET.has(href) || seen.has(href)) continue;
    seen.add(href);
    result.push(href);
  }
  return result;
}

/**
 * Pure sidebar resolver enforcing strict governance precedence:
 *   1. Super Admin granular features (`enabledFeatures[key] === false` always wins)
 *   2. Tenant custom section ordering, renamed headings, item segregation, and optional hides
 *      (with hard core locks on `/` and `/settings`)
 *   3. Forward-compatible fallback placement for any newly added platform items
 *   4. Automatic cleanup of groups that end up with zero visible items
 */
export function applySidebarLayout(
  defaultGroups: NavGroup[],
  layout: SidebarLayoutConfig | null | undefined,
  enabledFeatures?: Record<string, boolean> | null,
): NavGroup[] {
  const featureMap = enabledFeatures ?? {};
  const itemByHref = new Map<string, NavItem>();
  const defaultGroupLabelByHref = new Map<string, string>();
  const featureFilteredDefaults: NavGroup[] = [];

  for (const group of defaultGroups) {
    const filteredItems: NavItem[] = [];

    for (const item of group.items) {
      if (item.children && item.children.length > 0) {
        const visibleChildren = item.children.filter((child) => {
          const fk = featureKeyForHref(child.href);
          return !(fk && featureMap[fk] === false);
        });
        if (visibleChildren.length === 0) {
          continue;
        }
        const resolvedItem: NavItem = { ...item, children: visibleChildren };
        filteredItems.push(resolvedItem);
        itemByHref.set(item.href, resolvedItem);
        defaultGroupLabelByHref.set(item.href, group.label);
      } else {
        const fk = featureKeyForHref(item.href);
        if (fk && featureMap[fk] === false) {
          continue;
        }
        filteredItems.push(item);
        itemByHref.set(item.href, item);
        defaultGroupLabelByHref.set(item.href, group.label);
      }
    }

    if (filteredItems.length > 0) {
      featureFilteredDefaults.push({
        label: group.label,
        items: filteredItems,
      });
    }
  }

  if (!layout || !Array.isArray(layout.groups) || layout.groups.length === 0) {
    return featureFilteredDefaults;
  }

  const hiddenSet = new Set<string>();
  if (Array.isArray(layout.hidden_items)) {
    for (const href of layout.hidden_items) {
      if (typeof href === "string" && !CORE_LOCKED_SIDEBAR_SET.has(href)) {
        hiddenSet.add(href);
      }
    }
  }

  const placedHrefs = new Set<string>();
  const resolvedGroups: Array<{ id: string; label: string; items: NavItem[] }> = [];

  for (let idx = 0; idx < layout.groups.length; idx += 1) {
    const groupDef = layout.groups[idx];
    if (!groupDef) continue;
    const groupItems: NavItem[] = [];

    for (const href of groupDef.items ?? []) {
      if (placedHrefs.has(href)) continue;
      const item = itemByHref.get(href);
      if (!item) continue;
      placedHrefs.add(href);
      if (hiddenSet.has(href)) continue;
      groupItems.push(item);
    }

    resolvedGroups.push({
      id: groupDef.id || `section-${idx + 1}`,
      label: sanitizeSectionLabel(groupDef.label || "") || `Section ${idx + 1}`,
      items: groupItems,
    });
  }

  // Forward-compatible placement for any valid platform item not present in layout.groups.
  for (const [href, item] of itemByHref.entries()) {
    if (placedHrefs.has(href)) continue;
    placedHrefs.add(href);
    if (hiddenSet.has(href)) continue;

    const meta = SIDEBAR_ITEM_META_BY_HREF[href];
    const defaultLabel = defaultGroupLabelByHref.get(href) ?? "Other";

    let targetGroup =
      (meta ? resolvedGroups.find((g) => g.id === meta.defaultGroupId) : undefined) ??
      resolvedGroups.find((g) => g.label.toLowerCase() === defaultLabel.toLowerCase());

    if (!targetGroup) {
      if (resolvedGroups.length > 0) {
        targetGroup = href === "/" ? resolvedGroups[0] : resolvedGroups[resolvedGroups.length - 1];
      } else {
        targetGroup = { id: meta?.defaultGroupId ?? "other", label: defaultLabel, items: [] };
        resolvedGroups.push(targetGroup);
      }
    }

    targetGroup.items.push(item);
  }

  return resolvedGroups
    .filter((group) => group.items.length > 0)
    .map((group) => ({
      label: group.label,
      items: group.items,
    }));
}

export const applySidebarLayoutAndFeatures = applySidebarLayout;

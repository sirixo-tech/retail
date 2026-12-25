"use client";

import { AppShell, initObservability, setObservabilityContext, useBrandConfig, type NavGroup } from "@selfx/ui";
import {
  Activity,
  AlertCircle,
  Bell,
  BookOpen,
  Building2,
  Code2,
  Coins,
  Cpu,
  CreditCard,
  Database,
  Download,
  FileText,
  Globe,
  HeartPulse,
  KeyRound,
  Landmark,
  Languages,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Link2,
  Mail,
  MessageSquare,
  Package,
  PieChart,
  Receipt,
  Settings,
  Shield,
  SlidersHorizontal,
  Store,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, resolveConsolePath } from "../lib/api";
import { AdminAiWidget } from "./admin-ai-widget";

const DEFAULT_ADMIN_LOGO = "/superadmin/selfx-logo.png";

function normalizeAdminLogoUrl(url: string | null | undefined): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/superadmin/")) return trimmed;
  if (
    trimmed.startsWith("/selfx-logo") ||
    trimmed.startsWith("/logo") ||
    trimmed.startsWith("/brands") ||
    trimmed.startsWith("/logos") ||
    trimmed.startsWith("/favicon")
  ) {
    return `/superadmin${trimmed}`;
  }
  return trimmed;
}

const groups: NavGroup[] = [
  { label: "Main", items: [{ href: "/", label: "Dashboard", icon: LayoutDashboard, exact: true }] },
  {
    label: "Platform",
    items: [
      {
        href: "/tenants",
        label: "Accounts",
        icon: Store,
        children: [
          { href: "/tenants", label: "Stores", icon: Store },
          { href: "/organizations", label: "Organizations", icon: Building2 },
          { href: "/staff", label: "Staff", icon: UserCheck },
          { href: "/roles", label: "Roles", icon: Shield },
        ],
      },
      { href: "/orders", label: "Orders", icon: Package },
      {
        href: "/plans",
        label: "Billing",
        icon: Receipt,
        children: [
          { href: "/plans", label: "Plans", icon: Layers },
          { href: "/subscriptions", label: "Subscriptions", icon: Receipt },
          { href: "/payment-links", label: "Payment Links", icon: Link2 },
          { href: "/payments-overview", label: "Payments Overview", icon: PieChart },
          { href: "/transactions", label: "Transactions", icon: Activity },
          { href: "/pending-payments", label: "Pending Payments", icon: AlertCircle },
          { href: "/invoices", label: "Invoices", icon: FileText },
          { href: "/gateways", label: "Payment Gateways", icon: CreditCard },
        ],
      },
      {
        href: "/catalog",
        label: "Catalog",
        icon: Package,
        children: [
          { href: "/catalog", label: "Products", icon: Package },
          { href: "/hardware", label: "Hardware", icon: Cpu },
        ],
      },
    ],
  },
  {
    label: "Operations",
    items: [
      {
        href: "/health",
        label: "Monitoring",
        icon: HeartPulse,
        children: [
          { href: "/health", label: "System Health", icon: HeartPulse },
          { href: "/impersonation-logs", label: "Impersonation Logs", icon: UserCheck },
          { href: "/backups", label: "Database Backups", icon: Database },
          { href: "/queue-monitoring", label: "Job Queues", icon: Cpu },
        ],
      },
      { href: "/support", label: "Support Tickets", icon: LifeBuoy },
      { href: "/how-it-works", label: "How It Works", icon: BookOpen },
    ],
  },
  {
    label: "Setup",
    items: [
      {
        href: "/general-settings",
        label: "Settings",
        icon: Settings,
        children: [
          { href: "/general-settings", label: "General Settings", icon: Settings },
          { href: "/modules", label: "Business Modules", icon: SlidersHorizontal },
          { href: "/landing-cms", label: "Landing Page CMS", icon: Globe },
          { href: "/ai-settings", label: "AI Settings", icon: Cpu },
          { href: "/push-notifications", label: "Push Notifications", icon: Bell },
          { href: "/google-login", label: "Google Login", icon: Shield },
          { href: "/legal", label: "Legal Entity", icon: Landmark },
          { href: "/mail-settings", label: "Mail Settings", icon: Mail },
          { href: "/sms-settings", label: "SMS Settings", icon: MessageSquare },
          { href: "/whatsapp-settings", label: "WhatsApp Settings", icon: MessageSquare },
        ],
      },
      {
        href: "/apps-updates",
        label: "System",
        icon: Download,
        children: [
          { href: "/apps-updates", label: "App Updates", icon: Download },
          { href: "/license", label: "White-Label License", icon: KeyRound },
          { href: "/docs/api", label: "Developer Hub", icon: Code2 },
        ],
      },
      {
        href: "/currencies",
        label: "Localization",
        icon: Globe,
        children: [
          { href: "/currencies", label: "Currencies", icon: Coins },
          { href: "/languages", label: "Languages", icon: Languages },
        ],
      },
    ],
  },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const brand = useBrandConfig();
  const [userName, setUserName] = useState("Super Admin");
  const [authState, setAuthState] = useState<"checking" | "authenticated" | "unauthenticated">("checking");
  const [platformLogo, setPlatformLogo] = useState<string>(DEFAULT_ADMIN_LOGO);

  useEffect(() => {
    initObservability({ app: "admin" });
  }, []);

  useEffect(() => {
    setObservabilityContext({ app: "admin", route: pathname });
  }, [pathname]);

  useEffect(() => {
    const stored = window.localStorage.getItem("selfx.logo");
    if (stored) setPlatformLogo(normalizeAdminLogoUrl(stored) ?? DEFAULT_ADMIN_LOGO);

    // Hydrate persisted platform logo from backend settings so uploads persist across browsers
    api<{ data?: { branding?: { logo_url?: string } } }>("/api/v1/platform/settings")
      .then((res) => {
        const remoteLogo = res?.data?.branding?.logo_url;
        if (remoteLogo && typeof remoteLogo === "string") {
          window.localStorage.setItem("selfx.logo", remoteLogo);
          setPlatformLogo(normalizeAdminLogoUrl(remoteLogo) ?? DEFAULT_ADMIN_LOGO);
        }
      })
      .catch(() => {});

    function onLogoChange(e: Event) {
      const custom = e as CustomEvent<string>;
      if (custom.detail) setPlatformLogo(normalizeAdminLogoUrl(custom.detail) ?? DEFAULT_ADMIN_LOGO);
      else {
        const next = window.localStorage.getItem("selfx.logo");
        setPlatformLogo(normalizeAdminLogoUrl(next) ?? DEFAULT_ADMIN_LOGO);
      }
    }
    window.addEventListener("selfx-logo-changed", onLogoChange);
    return () => window.removeEventListener("selfx-logo-changed", onLogoChange);
  }, []);

  useEffect(() => {
    let active = true;
    api<{ data?: { name?: string; kind?: string } }>("/api/v1/auth/platform/me")
      .then((res) => {
        if (!active) return;
        if (res.data?.kind && res.data.kind !== "platform") {
          setAuthState("unauthenticated");
          window.location.replace(resolveConsolePath("/login?error=platform_required"));
          return;
        }
        if (res.data?.name) setUserName(res.data.name);
        if ((res.data as { must_enable_two_factor?: boolean } | undefined)?.must_enable_two_factor && !window.location.pathname.includes("/profile")) {
          window.location.replace("/superadmin/profile");
          return;
        }
        setAuthState("authenticated");
      })
      .catch(() => {
        if (!active) return;
        setAuthState("unauthenticated");
        window.location.replace(resolveConsolePath("/login"));
      });

    return () => {
      active = false;
    };
  }, []);

  const resolvedGroups = useMemo(
    () =>
      groups.map((g) => {
        const withBase = (href: string) =>
          href.startsWith("http") || href.startsWith("/superadmin")
            ? href
            : `/superadmin${href === "/" ? "" : href}`;
        return {
          ...g,
          items: g.items.map((item) => ({
            ...item,
            href: withBase(item.href),
            children: item.children?.map((child) => ({ ...child, href: withBase(child.href) })),
          })),
        };
      }),
    [],
  );

  const renderAdminLink = useCallback(
    (linkProps: {
      href: string;
      target?: string;
      rel?: string;
      className?: string;
      title?: string;
      "aria-label"?: string;
      onClick?: () => void;
      children: ReactNode;
    }) => {
      const target = linkProps.href.replace(/^\/superadmin(?=\/|$)/, "") || "/";
      return (
        <Link
          href={target}
          className={linkProps.className}
          title={linkProps.title}
          aria-label={linkProps["aria-label"]}
          onClick={linkProps.onClick}
        >
          {linkProps.children}
        </Link>
      );
    },
    [],
  );

  async function handleLogout() {
    try {
      await api("/api/v1/auth/platform/logout", { method: "POST" });
    } catch {
      // Continue even if network error
    }
    window.location.replace(resolveConsolePath("/login"));
  }

  if (authState === "checking") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg">
        <div className="flex flex-col items-center gap-3">
          <div className="size-6 animate-spin rounded-full border-2 border-line border-t-accent" />
          <span className="text-xs font-medium text-muted">Checking platform session...</span>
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

  const activePathname = pathname?.startsWith("/superadmin")
    ? pathname
    : `/superadmin${pathname === "/" ? "" : pathname}`;

  return (
    <AppShell
      accent="orange"
      storageKeyPrefix="admin"
      showGroupHeaders={true}
      showChildCounts={true}
      showSidebarLogout={true}
      showSidebarClock={false}
      product={brand.short_name || brand.app_name}
      logoUrl={normalizeAdminLogoUrl(brand.logo_light_url) || platformLogo}
      darkLogoUrl={normalizeAdminLogoUrl(brand.logo_dark_url)}
      logoWidthPx={140}
      groups={resolvedGroups}
      renderLink={renderAdminLink}
      pathname={activePathname}
      user={{ name: userName, role: "Platform" }}
      onLogout={handleLogout}
      profileHref="/superadmin/profile"
      manageLanguagesHref="/superadmin/languages"
      manageLanguagesLabel="Manage languages"
      locationSlot={
        <div className="inline-flex w-full items-center gap-2 rounded-xl border border-accent/20 bg-accent-soft px-3 py-1.5 text-[12.5px] font-semibold text-accent-strong">
          <Shield size={13} strokeWidth={1.75} className="shrink-0 text-accent" />
          <span className="truncate">Platform admin</span>
        </div>
      }
    >
      {children}
      <footer className="mt-8 border-t border-line/60 pt-4 pb-6 text-center text-[11.5px] text-faint">
        © {new Date().getFullYear()} {brand.legal_name}. All rights reserved.
      </footer>
      <AdminAiWidget />
    </AppShell>
  );
}

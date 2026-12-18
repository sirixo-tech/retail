"use client";

import {
  ChevronDown,
  ChevronRight,
  LogOut,
  Menu,
  Search,
  User,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";

export type PortalAccent = "orange" | "violet" | "purple";

type AccentPalette = {
  primaryHex: string;
  secondaryHex: string;
  activeNav: string;
  softBtn: string;
  eyebrowText: string;
  avatarBg: string;
  badgeText: string;
  badgeBg: string;
  focusRing: string;
  ctaBtn: string;
  softFillStart: string;
};

const PALETTES: Record<PortalAccent, AccentPalette> = {
  orange: {
    primaryHex: "#ea580c",
    secondaryHex: "#64748b",
    activeNav: "bg-orange-50 text-[#ea580c] font-semibold dark:bg-orange-950/40 dark:text-orange-400",
    softBtn:
      "bg-orange-50 text-[#ea580c] border-orange-200 hover:bg-orange-100 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-900/60 dark:hover:bg-orange-950/70",
    eyebrowText: "text-[#ea580c] dark:text-orange-400",
    avatarBg: "bg-[#ea580c] text-white",
    badgeText: "text-[#ea580c] dark:text-orange-300",
    badgeBg: "bg-orange-50 dark:bg-orange-950/50",
    focusRing: "focus:border-[#ea580c] focus:ring-2 focus:ring-orange-100 dark:focus:ring-orange-950/60",
    ctaBtn: "bg-[#ea580c] hover:bg-[#c2410c] text-white",
    softFillStart: "rgba(234, 88, 12, 0.24)",
  },
  violet: {
    primaryHex: "#7c3aed",
    secondaryHex: "#64748b",
    activeNav: "bg-violet-50 text-[#7c3aed] font-semibold dark:bg-violet-950/40 dark:text-violet-300",
    softBtn:
      "bg-violet-50 text-[#7c3aed] border-violet-200 hover:bg-violet-100 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900/60 dark:hover:bg-violet-950/70",
    eyebrowText: "text-[#7c3aed] dark:text-violet-400",
    avatarBg: "bg-[#7c3aed] text-white",
    badgeText: "text-[#7c3aed] dark:text-violet-300",
    badgeBg: "bg-violet-50 dark:bg-violet-950/50",
    focusRing: "focus:border-[#7c3aed] focus:ring-2 focus:ring-violet-100 dark:focus:ring-violet-950/60",
    ctaBtn: "bg-[#7c3aed] hover:bg-[#6d28d9] text-white",
    softFillStart: "rgba(124, 58, 237, 0.24)",
  },
  purple: {
    primaryHex: "#6d28d9",
    secondaryHex: "#64748b",
    activeNav: "bg-purple-50 text-[#6d28d9] font-semibold dark:bg-purple-950/40 dark:text-purple-300",
    softBtn:
      "bg-purple-50 text-[#6d28d9] border-purple-200 hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900/60 dark:hover:bg-purple-950/70",
    eyebrowText: "text-[#6d28d9] dark:text-purple-400",
    avatarBg: "bg-[#6d28d9] text-white",
    badgeText: "text-[#6d28d9] dark:text-purple-300",
    badgeBg: "bg-purple-50 dark:bg-purple-950/50",
    focusRing: "focus:border-[#6d28d9] focus:ring-2 focus:ring-purple-100 dark:focus:ring-purple-950/60",
    ctaBtn: "bg-[#6d28d9] hover:bg-[#5b21b6] text-white",
    softFillStart: "rgba(109, 40, 217, 0.24)",
  },
};

export function getPortalPalette(accent: PortalAccent): AccentPalette {
  return PALETTES[accent];
}

export function formatPortalInr(paise: number | null | undefined): string {
  const num = Number(paise ?? 0) / 100;
  return `₹${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function greetingHeadline(name?: string | null): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const clean = (name || "there").trim();
  return `${part}, ${clean}`;
}

export function formattedToday(): string {
  return new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export type PortalNavItem = {
  id: string;
  label: string;
  icon: ReactNode;
  badge?: string | number | null;
};

export type PortalNavGroup = {
  heading?: string;
  items: PortalNavItem[];
};

export function UnifiedPortalShell({
  accent,
  brandName,
  brandLogo,
  portalEyebrow,
  activeTab,
  activeLabel,
  onSelectTab,
  navGroups,
  userName,
  userSubtitle,
  userRoleBadge,
  searchQuery,
  onSearchChange,
  searchPlaceholder = "Search...",
  headerActions,
  banner,
  onLogout,
  printHideAll = false,
  children,
}: {
  accent: PortalAccent;
  brandName: string;
  brandLogo?: string | null;
  portalEyebrow: string;
  activeTab: string;
  activeLabel: string;
  onSelectTab: (tabId: string) => void;
  navGroups: PortalNavGroup[];
  userName: string;
  userSubtitle?: string | null;
  userRoleBadge?: string;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  searchPlaceholder?: string;
  headerActions?: ReactNode;
  banner?: ReactNode;
  onLogout?: () => void;
  printHideAll?: boolean;
  children: ReactNode;
}) {
  const palette = PALETTES[accent];
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const initial = (userName || "U").trim().charAt(0).toUpperCase();

  const renderNavContent = () => (
    <div className="flex h-full flex-col justify-between py-4 px-3">
      <div className="space-y-5 overflow-y-auto pr-0.5">
        <div className="flex items-center justify-between px-2 pb-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {brandLogo ? (
              <img src={brandLogo} alt={brandName} className="h-8 w-8 rounded-lg object-cover border border-line" />
            ) : (
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl font-bold text-sm shadow-sm ${palette.avatarBg}`}>
                {brandName.trim().charAt(0).toUpperCase() || "S"}
              </div>
            )}
            <span className="truncate text-[14.5px] font-bold tracking-tight text-ink">{brandName}</span>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded-lg p-1 text-muted hover:text-ink cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-4">
          {navGroups.map((group, idx) => (
            <div key={group.heading || idx} className="space-y-1">
              {group.heading && (
                <div className="px-3 pb-1 text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  {group.heading}
                </div>
              )}
              {group.items.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors cursor-pointer ${
                      isActive ? palette.activeNav : "text-muted hover:bg-surface-muted/80 hover:text-ink font-medium"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="shrink-0">{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge !== null && item.badge !== 0 && item.badge !== "" && (
                      <span
                        className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          isActive ? `${palette.badgeBg} ${palette.badgeText}` : "bg-surface-muted text-muted"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-line pt-3 space-y-1">
        <button
          type="button"
          onClick={() => {
            onSelectTab("profile");
            setMobileOpen(false);
          }}
          className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition-colors cursor-pointer ${
            activeTab === "profile" ? palette.activeNav : "text-muted hover:bg-surface-muted/80 hover:text-ink font-medium"
          }`}
        >
          <User className="h-4 w-4 shrink-0" />
          <span>Profile</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className={`min-h-screen bg-bg text-ink flex ${printHideAll ? "print:hidden" : ""}`}>
      {/* Desktop Fixed Sidebar */}
      {!sidebarCollapsed && (
        <aside className="hidden lg:block w-[240px] shrink-0 border-r border-line bg-surface sticky top-0 h-screen print:hidden">
          {renderNavContent()}
        </aside>
      )}

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex print:hidden">
          <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-[256px] max-w-[85vw] bg-surface h-full border-r border-line shadow-2xl">
            {renderNavContent()}
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 bg-surface/95 backdrop-blur border-b border-line px-4 sm:px-6 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined" && window.innerWidth < 1024) {
                  setMobileOpen(true);
                } else {
                  setSidebarCollapsed((v) => !v);
                }
              }}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-sm transition cursor-pointer ${palette.softBtn}`}
              title="Toggle menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {onSearchChange && (
              <div className="relative flex-1 max-w-[320px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted" />
                <input
                  value={searchQuery ?? ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  className={`h-9 w-full rounded-full border border-line bg-bg/70 pl-9 pr-8 text-[12.5px] text-ink placeholder:text-muted outline-none ${palette.focusRing}`}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => onSearchChange("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted hover:text-ink cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {headerActions}

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-full border border-line bg-surface pl-1.5 pr-2.5 py-1 hover:bg-surface-muted transition cursor-pointer"
              >
                <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${palette.avatarBg}`}>
                  {initial}
                </span>
                <span className="hidden sm:block text-left leading-tight">
                  <span className="block text-[12px] font-semibold text-ink max-w-[140px] truncate">{userName}</span>
                  {userSubtitle && (
                    <span className="block text-[10.5px] text-muted max-w-[140px] truncate">{userSubtitle}</span>
                  )}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-muted" />
              </button>

              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 mt-2 w-60 z-20 rounded-2xl border border-line bg-surface shadow-xl p-2">
                    <div className="px-3 py-2.5 border-b border-line flex items-center gap-2.5">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${palette.avatarBg}`}>
                        {initial}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-ink truncate">{userName}</div>
                        {userSubtitle && <div className="text-[11px] text-muted truncate">{userSubtitle}</div>}
                        {userRoleBadge && (
                          <span className={`mt-1 inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold ${palette.badgeBg} ${palette.badgeText}`}>
                            {userRoleBadge}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onSelectTab("profile");
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        <User className="h-3.5 w-3.5 text-muted" /> Profile
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onSelectTab("home");
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] text-ink hover:bg-surface-muted cursor-pointer"
                      >
                        <ChevronRight className="h-3.5 w-3.5 text-muted" /> Overview Home
                      </button>
                    </div>
                    {onLogout && (
                      <div className="border-t border-line pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onLogout();
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <LogOut className="h-3.5 w-3.5" /> Logout
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Subheader + Breadcrumb */}
        <div className="mx-auto w-full max-w-[1320px] px-4 sm:px-6 pt-5 pb-10 space-y-5 print:p-0 print:max-w-none">
          {banner ? <div className="print:hidden">{banner}</div> : null}

          <div className="flex flex-wrap items-end justify-between gap-2 print:hidden">
            <div>
              <div className={`text-[10.5px] font-bold uppercase tracking-wider ${palette.eyebrowText}`}>
                {portalEyebrow}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-ink mt-0.5">{activeLabel}</h1>
            </div>
            <div className="flex items-center gap-1.5 text-[12px] text-muted">
              <span>Home</span>
              <ChevronRight className="h-3.5 w-3.5 text-faint" />
              <span className={`rounded-md px-2 py-0.5 font-semibold ${palette.badgeBg} ${palette.badgeText}`}>
                {activeLabel}
              </span>
            </div>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}

export type KpiTileSpec = {
  label: string;
  value: string;
  sublabel?: string;
  icon: ReactNode;
  iconBg?: string;
};

export function PortalKpiGrid({ tiles }: { tiles: KpiTileSpec[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {tiles.map((t) => (
        <div
          key={t.label}
          className="rounded-2xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex items-center gap-3.5"
        >
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${t.iconBg || "bg-surface-muted text-ink"}`}>
            {t.icon}
          </div>
          <div className="min-w-0">
            <div className="text-[11.5px] font-medium text-muted truncate">{t.label}</div>
            <div className="text-[18px] sm:text-[19px] font-bold tracking-tight text-ink mt-0.5 truncate tabular-nums">{t.value}</div>
            {t.sublabel && <div className="text-[11px] text-faint truncate mt-0.5">{t.sublabel}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export type MonthlyChartPoint = {
  label: string;
  primary: number;
  secondary?: number;
};

export function PortalTwelveMonthChart({
  accent,
  title,
  subtitle,
  headlineTotal,
  headlineSub,
  primaryLabel,
  secondaryLabel = "Paid",
  points,
  footerText,
}: {
  accent: PortalAccent;
  title: string;
  subtitle: string;
  headlineTotal: string;
  headlineSub: string;
  primaryLabel: string;
  secondaryLabel?: string;
  points: MonthlyChartPoint[];
  footerText?: string;
}) {
  const palette = PALETTES[accent];
  const width = 640;
  const height = 210;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;

  const data = points.length > 0 ? points : [{ label: "Now", primary: 0, secondary: 0 }];
  const maxVal = Math.max(
    100,
    ...data.map((d) => Math.max(d.primary || 0, d.secondary || 0))
  );

  const coord = (idx: number, val: number) => {
    const x = data.length <= 1 ? padL + chartW / 2 : padL + (idx / (data.length - 1)) * chartW;
    const y = padT + chartH - (Math.max(0, val) / maxVal) * chartH;
    return { x, y };
  };

  const primaryCoords = data.map((d, i) => coord(i, d.primary));
  const secondaryCoords = data.map((d, i) => coord(i, d.secondary ?? 0));

  const linePath = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

  const pLine = linePath(primaryCoords);
  const sLine = linePath(secondaryCoords);
  const pArea =
    primaryCoords.length > 0
      ? `${pLine} L ${primaryCoords[primaryCoords.length - 1].x.toFixed(1)} ${(padT + chartH).toFixed(1)} L ${primaryCoords[0].x.toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : "";

  const ticks = [0, 0.5, 1];
  const gradId = `portalAreaGrad_${accent}`;

  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between h-full">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3">
        <div>
          <h3 className="text-[14.5px] font-bold text-ink">{title}</h3>
          <p className="text-[11.5px] text-muted mt-0.5">{subtitle}</p>
        </div>
        <div className="text-right">
          <div className="text-[17px] font-bold text-ink tabular-nums">{headlineTotal}</div>
          <div className="text-[11px] text-faint">{headlineSub}</div>
        </div>
      </div>

      <div className="w-full overflow-hidden">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[210px] select-none">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={palette.primaryHex} stopOpacity="0.28" />
              <stop offset="100%" stopColor={palette.primaryHex} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {ticks.map((t) => {
            const val = maxVal * t;
            const y = padT + chartH - t * chartH;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth="1"
                  className="text-line"
                />
                <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="currentColor" className="text-faint">
                  {val >= 1000 ? `₹${Math.round(val / 1000)}k` : `₹${Math.round(val)}`}
                </text>
              </g>
            );
          })}

          {pArea && <path d={pArea} fill={`url(#${gradId})`} />}
          {sLine && <path d={sLine} fill="none" stroke={palette.secondaryHex} strokeWidth="1.8" strokeDasharray="4 3" />}
          {pLine && <path d={pLine} fill="none" stroke={palette.primaryHex} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />}

          {data.map((d, idx) => {
            const pt = primaryCoords[idx];
            return (
              <g key={d.label}>
                <circle cx={pt.x} cy={pt.y} r="3" fill={palette.primaryHex} />
                {(data.length <= 12 || idx % 2 === 0) && (
                  <text x={pt.x} y={height - 8} textAnchor="middle" fontSize="10" fill="currentColor" className="text-faint">
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      <div className="pt-3 border-t border-line flex flex-wrap items-center justify-between gap-3 text-[11.5px] text-muted">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: palette.primaryHex }} />
            <span className="font-medium text-ink">{primaryLabel}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
            <span className="font-medium text-ink">{secondaryLabel}</span>
          </span>
        </div>
        {footerText && <div className="text-[11px] text-muted">{footerText}</div>}
      </div>
    </div>
  );
}

export function PortalRightNowCard({
  title = "Right now",
  items,
  footerLeftLabel,
  footerLeftValue,
  footerRightLabel,
  footerRightValue,
  footerRightSub,
}: {
  title?: string;
  items: { label: string; value: string | number; icon: ReactNode; onClick?: () => void }[];
  footerLeftLabel: string;
  footerLeftValue: string;
  footerRightLabel: string;
  footerRightValue: string;
  footerRightSub?: string | null;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col justify-between h-full">
      <div>
        <h3 className="text-[14.5px] font-bold text-ink mb-3">{title}</h3>
        <div className="divide-y divide-line">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              onClick={it.onClick}
              className={`w-full flex items-center justify-between py-3 text-left transition ${it.onClick ? "hover:bg-surface-muted/70 rounded-lg px-1.5 -mx-1.5 cursor-pointer" : "cursor-default"}`}
            >
              <span className="flex items-center gap-2.5 text-[12.5px] font-medium text-muted">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface-muted text-muted">{it.icon}</span>
                {it.label}
              </span>
              <span className="text-[14px] font-bold text-ink tabular-nums">{it.value}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 pt-3.5 border-t border-line grid grid-cols-2 gap-3">
        <div>
          <div className="text-[11px] text-faint">{footerLeftLabel}</div>
          <div className="text-[14.5px] font-bold text-ink mt-0.5 tabular-nums">{footerLeftValue}</div>
        </div>
        <div>
          <div className="text-[11px] text-faint">{footerRightLabel}</div>
          <div className="text-[14.5px] font-bold text-ink mt-0.5 tabular-nums">{footerRightValue}</div>
          {footerRightSub && <div className="text-[10.5px] text-faint">{footerRightSub}</div>}
        </div>
      </div>
    </div>
  );
}

export function PortalProfileCard({
  accent,
  name,
  subtitle,
  fields,
  rightSlot,
}: {
  accent: PortalAccent;
  name: string;
  subtitle?: string | null;
  fields: { label: string; value: string }[];
  rightSlot?: ReactNode;
}) {
  const palette = PALETTES[accent];
  const initial = (name || "U").trim().charAt(0).toUpperCase();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div className="rounded-2xl border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex items-center gap-3.5 pb-5 border-b border-line">
          <div className={`flex h-12 w-12 items-center justify-center rounded-full text-lg font-bold ${palette.avatarBg}`}>
            {initial}
          </div>
          <div>
            <div className="text-[15.5px] font-bold text-ink">{name}</div>
            {subtitle && <div className="text-[12.5px] text-muted">{subtitle}</div>}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5">
          {fields.map((f) => (
            <div key={f.label}>
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-faint">{f.label}</div>
              <div className="mt-1 text-[13px] font-medium text-ink break-words">{f.value || "—"}</div>
            </div>
          ))}
        </div>
      </div>

      {rightSlot && (
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {rightSlot}
        </div>
      )}
    </div>
  );
}

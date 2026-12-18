"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLink, MessageSquare, Settings, ShoppingBag, Smartphone, Truck } from "lucide-react";

interface DeliveryNavProps {
  chatBadgeCount?: number;
}

export function DeliveryNav({ chatBadgeCount }: DeliveryNavProps) {
  const pathname = usePathname();

  const navItems = [
    {
      href: "/fleet",
      label: "Fleet Command",
      icon: Truck,
      exact: false,
    },
    {
      href: "/orders",
      label: "Orders & Dispatch",
      icon: ShoppingBag,
      exact: false,
    },
    {
      href: "/delivery/chat",
      label: "Driver Chat",
      icon: MessageSquare,
      exact: false,
      badge: chatBadgeCount && chatBadgeCount > 0 ? chatBadgeCount : undefined,
    },
    {
      href: "/online-store/settings?tab=delivery",
      label: "Drivers & PWA Settings",
      icon: Settings,
      exact: false,
    },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface/95 p-1.5 shadow-2xs backdrop-blur-sm">
      <div className="flex items-center gap-1.5 overflow-x-auto sm:gap-2">
        {navItems.map((item) => {
          const cleanHref = item.href.split("?")[0] ?? item.href;
          const isActive = item.exact
            ? pathname === cleanHref
            : pathname === cleanHref || (cleanHref !== "/delivery" && pathname.startsWith(cleanHref + "/"));
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all sm:text-sm ${
                isActive
                  ? "bg-accent text-accent-ink shadow-xs"
                  : "text-muted hover:bg-surface-muted hover:text-ink"
              }`}
            >
              <Icon size={16} className={isActive ? "text-accent-ink/90" : "text-faint"} />
              <span>{item.label}</span>
              {item.badge ? (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                    isActive ? "bg-white/20 text-accent-ink" : "bg-accent-soft text-accent"
                  }`}
                >
                  {item.badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>

      <Link
        href="/driver-app"
        target="_blank"
        className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-accent-ink shadow-xs transition hover:bg-accent-hover"
      >
        <Smartphone size={15} />
        <span>Launch Driver PWA</span>
        <ExternalLink size={13} className="opacity-80" />
      </Link>
    </div>
  );
}

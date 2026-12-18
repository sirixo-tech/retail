"use client";

import { cn } from "@selfx/ui";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface PoActionItem {
  id: string;
  label: string;
  icon?: ReactNode;
  href?: string;
  external?: boolean;
  onClick?: () => void;
  highlighted?: boolean;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
}

export interface PoActionGroup {
  heading: string;
  items: PoActionItem[];
}

export function PoActionsMenu({
  groups,
  triggerLabel = "Open order actions",
  align = "right",
  buttonClassName,
}: {
  groups: PoActionGroup[];
  triggerLabel?: string;
  align?: "left" | "right";
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleGroups = groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => !i.hidden),
    }))
    .filter((g) => g.items.length > 0);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onClickOutside(e: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function onScroll() {
      setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClickOutside);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClickOutside);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  function toggleMenu(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    if (open) {
      setOpen(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 232;
    const estHeight = Math.min(420, visibleGroups.reduce((acc, g) => acc + 28 + g.items.length * 40, 24));
    const top =
      rect.bottom + 8 + estHeight > window.innerHeight
        ? Math.max(12, rect.top - estHeight - 8)
        : rect.bottom + 8;
    const left =
      align === "left"
        ? Math.min(window.innerWidth - menuWidth - 12, Math.max(12, rect.left))
        : Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth));
    setPos({ top, left });
    setOpen(true);
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggleMenu}
        className={cn(
          "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-[12px] border border-line bg-surface text-muted transition hover:border-[#6D28D9]/40 hover:bg-surface-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40",
          buttonClassName,
        )}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>

      {open ? (
        <div
          ref={menuRef}
          role="menu"
          onClick={(e) => e.stopPropagation()}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-50 w-[252px] max-h-[80vh] overflow-y-auto rounded-[16px] border border-line bg-surface p-2 shadow-[0_14px_34px_rgba(20,18,43,0.14)] dark:shadow-[0_14px_34px_rgba(0,0,0,0.5)]"
        >
          {visibleGroups.map((group, gIdx) => (
            <div key={group.heading} className={gIdx > 0 ? "mt-2 border-t border-line pt-2" : ""}>
              <div className="px-3 pb-1 pt-0.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted">
                {group.heading}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const itemCls = cn(
                    "group flex min-h-[38px] w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[13px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/40",
                    item.disabled && "pointer-events-none opacity-45",
                    item.danger
                      ? "text-[#9F1239] hover:bg-[#FFE4E6]/70 dark:text-rose-400 dark:hover:bg-rose-950/50"
                      : item.highlighted
                        ? "bg-[#F1EAFE] font-semibold text-[#5B21B6] hover:bg-[#E5D5FC] dark:bg-violet-950/60 dark:text-violet-200"
                        : "text-ink hover:bg-surface-muted dark:hover:bg-slate-800",
                  );

                  const iconWrapCls = cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-[7px] transition",
                    item.danger
                      ? "bg-[#FFE4E6]/70 text-[#9F1239] dark:bg-rose-950/60 dark:text-rose-400"
                      : item.highlighted
                        ? "bg-[#6D28D9]/15 text-[#6D28D9] dark:bg-violet-500/20 dark:text-violet-300"
                        : "bg-surface-muted/80 text-muted group-hover:bg-[#F1EAFE] group-hover:text-[#6D28D9] dark:bg-slate-800/80 dark:group-hover:bg-violet-950/60 dark:group-hover:text-violet-300",
                  );

                  const content = (
                    <>
                      {item.icon ? <span className={iconWrapCls}>{item.icon}</span> : null}
                      <span className="truncate">{item.label}</span>
                    </>
                  );

                  if (item.href && item.external) {
                    return (
                      <a
                        key={item.id}
                        role="menuitem"
                        href={item.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setOpen(false)}
                        className={itemCls}
                      >
                        {content}
                      </a>
                    );
                  }
                  if (item.href) {
                    return (
                      <Link
                        key={item.id}
                        role="menuitem"
                        href={item.href}
                        onClick={() => setOpen(false)}
                        className={itemCls}
                      >
                        {content}
                      </Link>
                    );
                  }
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      disabled={item.disabled}
                      onClick={() => {
                        setOpen(false);
                        item.onClick?.();
                      }}
                      className={cn(itemCls, "cursor-pointer")}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

"use client";

import { Building2, CreditCard, Store } from "lucide-react";
import type { ReactNode } from "react";

export interface EntityCardStat {
  label: string;
  value: number | string;
}

export interface EntityCardProps {
  kind: "tenant" | "organization";
  name: string;
  slug: string;
  status: string;
  typeLabel: string;
  planName: string;
  planCycle?: string;
  planBadge?: string;
  stats: [EntityCardStat, EntityCardStat, EntityCardStat];
  ownerEmail: string;
  actions: ReactNode;
}

function getInitials(name: string, fallback: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  if (parts.length === 1 && parts[0].length >= 2) return parts[0].slice(0, 2).toUpperCase();
  return (name[0] || fallback).toUpperCase();
}

export function EntityCard({
  kind,
  name,
  slug,
  status,
  typeLabel,
  planName,
  planCycle,
  planBadge,
  stats,
  ownerEmail,
  actions,
}: EntityCardProps) {
  const norm = (status || "active").toLowerCase();
  const isActive = norm === "active";
  const isSuspended = norm === "suspended";
  const isRemoved = norm === "removed" || norm === "archived" || norm === "deleted";
  const isPending = !isActive && !isSuspended && !isRemoved;

  const borderClass = isSuspended
    ? "border-rose-300/85 hover:border-rose-400 dark:border-rose-800/80"
    : isRemoved
      ? "border-line hover:border-muted/50"
      : isPending
        ? "border-amber-300/85 hover:border-amber-400 dark:border-amber-700/80"
        : kind === "organization"
          ? "border-sky-300/85 hover:border-sky-400 dark:border-sky-700/80"
          : "border-emerald-300/85 hover:border-emerald-400 dark:border-emerald-700/80";

  const avatarClass = isSuspended
    ? "bg-rose-600 text-white"
    : isRemoved
      ? "bg-slate-500 text-white"
      : isPending
        ? "bg-amber-600 text-white"
        : kind === "organization"
          ? "bg-sky-600 text-white"
          : "bg-emerald-600 text-white";

  const pillClass = isSuspended
    ? "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
    : isRemoved
      ? "bg-surface-muted text-muted"
      : isPending
        ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
        : kind === "organization"
          ? "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
          : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";

  const dotClass = isSuspended
    ? "bg-rose-500"
    : isRemoved
      ? "bg-slate-400"
      : isPending
        ? "bg-amber-500"
        : kind === "organization"
          ? "bg-sky-500"
          : "bg-emerald-500";

  const statusText = isActive
    ? "Active"
    : isSuspended
      ? "Suspended"
      : isRemoved
        ? "Removed"
        : norm === "pending_approval"
          ? "Pending"
          : status;

  const TypeIcon = kind === "organization" ? Building2 : Store;
  const cycleText = planCycle
    ? planCycle.charAt(0).toUpperCase() + planCycle.slice(1)
    : null;

  return (
    <article
      className={`flex flex-col rounded-2xl border-2 bg-surface p-4 shadow-2xs transition ${borderClass}`}
    >
      {/* Top Identity Row */}
      <div className="flex items-start gap-3">
        <div
          className={`flex size-12 shrink-0 items-center justify-center rounded-xl text-[15px] font-semibold shadow-2xs ${avatarClass}`}
        >
          {getInitials(name, kind === "organization" ? "O" : "S")}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink">{name}</h3>
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${pillClass}`}
            >
              <span className={`size-1.5 rounded-full ${dotClass}`} />
              {statusText}
            </span>
          </div>
          <p className="mt-0.5 truncate font-mono text-[12px] text-muted">{slug}</p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-[11.5px] text-faint">
            <TypeIcon size={11.5} className="shrink-0" />
            <span className="truncate">{typeLabel}</span>
          </p>
        </div>
      </div>

      {/* Tinted Plan + 3-Stat + Owner Email Block (Images 1 & 2) */}
      <div className="mt-3.5 overflow-hidden rounded-xl border border-line/70 bg-surface-muted/55">
        <div className="flex items-center justify-between gap-2 border-b border-line/60 px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-ink">
            <CreditCard size={13} className="shrink-0 text-muted" />
            <span className="truncate">
              {planName || "No plan"}
              {planName && cycleText ? ` · ${cycleText}` : ""}
            </span>
          </div>
          {planBadge ? (
            <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-strong">
              {planBadge}
            </span>
          ) : null}
        </div>

        <div className="grid grid-cols-3 divide-x divide-line/60 py-3 text-center">
          {stats.map((s) => (
            <div key={s.label} className="px-2">
              <p className="num text-[17px] font-semibold leading-tight text-ink">{s.value}</p>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                {s.label}
              </p>
            </div>
          ))}
        </div>

        <div className="border-t border-line/60 px-3.5 py-2">
          <p className="truncate text-[12px] text-muted" title={ownerEmail}>
            {ownerEmail}
          </p>
        </div>
      </div>

      {/* Right-aligned tinted icon-only footer buttons */}
      <div className="mt-3.5 flex items-center justify-end gap-1.5">{actions}</div>
    </article>
  );
}

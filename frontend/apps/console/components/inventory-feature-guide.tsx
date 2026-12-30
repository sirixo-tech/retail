"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Compass,
  Filter,
  GitBranch,
  Info,
  Layers,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  MousePointerClick,
  Network,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Table2,
  X,
} from "lucide-react";
import Link from "next/link";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  INVENTORY_FEATURE_GUIDES,
  type GuideConnectedFlow,
  type GuideOptionGroup,
  type GuideOptionItem,
  type InventoryGuidePageKey,
} from "./inventory-feature-guides";

export type { InventoryGuidePageKey };

type DrawerTabId = "overview" | "steps" | "options" | "flows";

const DRAWER_TABS: Array<{ id: DrawerTabId; label: string; shortLabel: string }> = [
  { id: "overview", label: "Overview & Why", shortLabel: "Overview" },
  { id: "steps", label: "Step-by-Step Flow", shortLabel: "Steps" },
  { id: "options", label: "Every Option Explained", shortLabel: "Options" },
  { id: "flows", label: "Connected Flows", shortLabel: "Flows" },
];

/**
 * Custom-crafted Incognito-style Hat & Glasses vector emblem.
 * Uses currentColor exclusively so it adapts cleanly across light, dark, and accent themes.
 */
function IncognitoGuideIcon({
  size = 18,
  className = "",
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Fedora crown with subtle center pinch */}
      <path
        d="M6.4 10.6L8.05 5.45C8.32 4.62 9.12 4.1 9.98 4.22L11.55 4.44C11.85 4.48 12.15 4.48 12.45 4.44L14.02 4.22C14.88 4.1 15.68 4.62 15.95 5.45L17.6 10.6H6.4Z"
        fill="currentColor"
      />
      {/* Sweeping hat brim */}
      <path
        d="M2.6 11.45C2.6 10.92 3.03 10.5 3.55 10.5H20.45C20.97 10.5 21.4 10.92 21.4 11.45C21.4 11.97 20.97 12.4 20.45 12.4H3.55C3.03 12.4 2.6 11.97 2.6 11.45Z"
        fill="currentColor"
      />
      {/* Left spectacle rim */}
      <circle
        cx="7.75"
        cy="16.75"
        r="3.1"
        stroke="currentColor"
        strokeWidth="1.95"
      />
      {/* Right spectacle rim */}
      <circle
        cx="16.25"
        cy="16.75"
        r="3.1"
        stroke="currentColor"
        strokeWidth="1.95"
      />
      {/* Nose bridge */}
      <path
        d="M10.85 16.45C11.2 15.95 12.8 15.95 13.15 16.45"
        stroke="currentColor"
        strokeWidth="1.95"
        strokeLinecap="round"
      />
      {/* Subtle lens shine dots */}
      <circle cx="6.85" cy="15.9" r="0.7" fill="currentColor" opacity="0.65" />
      <circle cx="15.35" cy="15.9" r="0.7" fill="currentColor" opacity="0.65" />
    </svg>
  );
}

function getGroupIcon(iconKey: GuideOptionGroup["iconKey"]): React.ReactElement {
  switch (iconKey) {
    case "controls":
      return <SlidersHorizontal className="h-3.5 w-3.5" />;
    case "filters":
      return <Filter className="h-3.5 w-3.5" />;
    case "table":
      return <Table2 className="h-3.5 w-3.5" />;
    case "modal":
      return <LayoutGrid className="h-3.5 w-3.5" />;
    case "actions":
      return <MousePointerClick className="h-3.5 w-3.5" />;
    case "lifecycle":
      return <GitBranch className="h-3.5 w-3.5" />;
    case "analytics":
      return <BarChart3 className="h-3.5 w-3.5" />;
    case "compliance":
      return <ShieldCheck className="h-3.5 w-3.5" />;
  }
}

function getOptionKindBadgeClass(kind: GuideOptionItem["kind"]): string {
  switch (kind) {
    case "Button":
      return "border-accent/25 bg-accent-soft text-accent-strong";
    case "Tab":
      return "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800/60 dark:bg-indigo-950/50 dark:text-indigo-300";
    case "Toggle":
      return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300";
    case "Modal":
      return "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-800/60 dark:bg-purple-950/50 dark:text-purple-300";
    case "Filter":
      return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300";
    case "Column":
      return "border-line bg-surface-muted text-ink-2";
    case "Field":
      return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300";
    case "Banner":
      return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300";
    case "Action":
      return "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800/60 dark:bg-teal-950/50 dark:text-teal-300";
  }
}

function getFlowDirectionMeta(direction: GuideConnectedFlow["direction"]): {
  label: string;
  badgeCls: string;
  icon: React.ReactElement;
} {
  switch (direction) {
    case "upstream":
      return {
        label: "Upstream · Feeds In",
        badgeCls:
          "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800/60 dark:bg-sky-950/50 dark:text-sky-300",
        icon: <ArrowDownRight className="h-3.5 w-3.5" />,
      };
    case "downstream":
      return {
        label: "Downstream · Next Step",
        badgeCls:
          "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300",
        icon: <ArrowUpRight className="h-3.5 w-3.5" />,
      };
    case "parallel":
      return {
        label: "Connected Companion",
        badgeCls:
          "border-purple-200 bg-purple-50 text-purple-700 dark:border-purple-800/60 dark:bg-purple-950/50 dark:text-purple-300",
        icon: <Network className="h-3.5 w-3.5" />,
      };
  }
}

export function InventoryFeatureGuideButton({
  pageKey,
  compact = false,
  className = "",
}: {
  pageKey: InventoryGuidePageKey;
  compact?: boolean;
  className?: string;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTabId>("overview");
  const [optionQuery, setOptionQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const contentScrollRef = useRef<HTMLDivElement | null>(null);
  const instanceId = useId();

  const guide = INVENTORY_FEATURE_GUIDES[pageKey];

  useEffect(() => {
    setMounted(true);
  }, []);

  // Close on Escape key & lock body scroll while drawer is open
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  // Reset scroll when switching tabs or reopening
  useEffect(() => {
    if (open && contentScrollRef.current) {
      contentScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [activeTab, open]);

  const totalOptionsCount = useMemo(
    () => guide.optionGroups.reduce((acc, g) => acc + g.items.length, 0),
    [guide],
  );

  const filteredOptionGroups = useMemo(() => {
    const q = optionQuery.trim().toLowerCase();
    if (!q) return guide.optionGroups;
    return guide.optionGroups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            item.kind.toLowerCase().includes(q) ||
            (item.permission ? item.permission.toLowerCase().includes(q) : false) ||
            group.groupTitle.toLowerCase().includes(q),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [guide, optionQuery]);

  const matchedOptionsCount = useMemo(
    () => filteredOptionGroups.reduce((acc, g) => acc + g.items.length, 0),
    [filteredOptionGroups],
  );

  const currentTabIndex = DRAWER_TABS.findIndex((t) => t.id === activeTab);

  function handleOpen() {
    setActiveTab("overview");
    setOptionQuery("");
    setOpen(true);
  }

  const drawerPortal =
    mounted && typeof document !== "undefined"
      ? createPortal(
          <AnimatePresence>
            {open ? (
              <div
                className="fixed inset-0 z-50 flex justify-end"
                role="dialog"
                aria-modal="true"
                aria-labelledby={`inv-guide-title-${instanceId}`}
              >
                {/* Glassmorphic Backdrop */}
                <motion.div
                  key="guide-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  onClick={() => setOpen(false)}
                  className="fixed inset-0 bg-black/45 backdrop-blur-xs cursor-pointer"
                />

                {/* Slide-Over Panel */}
                <motion.aside
                  key="guide-panel"
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ type: "spring", stiffness: 340, damping: 32 }}
                  className="relative z-10 flex h-full w-full max-w-[540px] flex-col border-l border-line bg-surface shadow-2xl"
                >
                  {/* Drawer Header */}
                  <div className="relative shrink-0 border-b border-line bg-gradient-to-br from-accent-soft/75 via-surface to-surface px-5 pt-5 pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3.5">
                        <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm ring-4 ring-accent-soft">
                          <IncognitoGuideIcon size={22} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-accent-strong">
                              <BookOpen className="h-3 w-3" />
                              {guide.category}
                            </span>
                          </div>
                          <h2
                            id={`inv-guide-title-${instanceId}`}
                            className="mt-1.5 text-[18px] font-semibold leading-tight tracking-tight text-ink"
                          >
                            {guide.title}
                          </h2>
                          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                            {guide.subtitle}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setOpen(false)}
                        aria-label="Close feature guide"
                        title="Close (Esc)"
                        className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Section Tabs with Framer Motion layoutId Underline */}
                    <div
                      role="tablist"
                      aria-label="Feature guide sections"
                      className="mt-4 -mx-1 flex items-center gap-1 overflow-x-auto px-1"
                    >
                      {DRAWER_TABS.map((tab) => {
                        const isActive = activeTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => setActiveTab(tab.id)}
                            className={`relative shrink-0 cursor-pointer px-3 py-2.5 text-[12px] font-semibold transition-colors ${
                              isActive ? "text-accent-strong" : "text-muted hover:text-ink"
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <span>{tab.label}</span>
                              {tab.id === "options" ? (
                                <span
                                  className={`rounded-md px-1.5 py-0.2 text-[10px] tabular-nums ${
                                    isActive
                                      ? "bg-accent-soft text-accent-strong"
                                      : "bg-surface-muted text-muted"
                                  }`}
                                >
                                  {totalOptionsCount}
                                </span>
                              ) : null}
                            </span>
                            {isActive ? (
                              <motion.span
                                layoutId={`inventory-guide-active-underline-${instanceId}`}
                                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                                className="absolute right-2 bottom-0 left-2 h-[2.5px] rounded-full bg-accent"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Scrollable Tab Content */}
                  <div
                    ref={contentScrollRef}
                    className="flex-1 overflow-y-auto px-5 py-5"
                  >
                    <AnimatePresence mode="wait">
                      {/* TAB 1: OVERVIEW & WHY */}
                      {activeTab === "overview" ? (
                        <motion.div
                          key="tab-overview"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-4"
                        >
                          {/* Key Distinction / Myth-Buster Banner (if present) */}
                          {guide.keyDistinction ? (
                            <div className="rounded-2xl border border-amber-300/80 bg-amber-50/75 p-4 dark:border-amber-700/60 dark:bg-amber-950/35">
                              <div className="flex items-start gap-3">
                                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  <Lightbulb className="h-4 w-4" />
                                </span>
                                <div className="min-w-0">
                                  <h3 className="text-[13px] font-semibold text-amber-950 dark:text-amber-100">
                                    {guide.keyDistinction.heading}
                                  </h3>
                                  <p className="mt-1 text-[12.5px] leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                                    {guide.keyDistinction.body}
                                  </p>
                                </div>
                              </div>
                            </div>
                          ) : null}

                          {/* Why This Feature Exists */}
                          <section className="rounded-2xl border border-line bg-bg/60 p-4">
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-accent-strong">
                              <Info className="h-3.5 w-3.5" />
                              <span>Why This Feature Exists</span>
                            </div>
                            <p className="mt-2 text-[13px] leading-relaxed text-ink">
                              {guide.whyItExists}
                            </p>
                          </section>

                          {/* When Your Team Should Use It */}
                          <section className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                              <ListChecks className="h-3.5 w-3.5 text-accent" />
                              <span>When Your Team Should Use It</span>
                            </div>
                            <ul className="mt-3 space-y-2">
                              {guide.whenToUse.map((item, idx) => (
                                <li
                                  key={idx}
                                  className="flex items-start gap-2.5 rounded-xl border border-line/70 bg-bg/45 px-3 py-2 text-[12.5px] leading-snug text-ink"
                                >
                                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </section>

                          {/* Real-World Supermarket / Dark Store Example */}
                          <section className="overflow-hidden rounded-2xl border border-accent/25 bg-surface shadow-2xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-accent/15 bg-accent-soft/55 px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="grid size-7 place-items-center rounded-lg bg-accent text-accent-ink">
                                  <Store className="h-3.5 w-3.5" />
                                </span>
                                <div>
                                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-accent-strong">
                                    Real-World Retail Example
                                  </p>
                                  <h3 className="text-[13px] font-semibold text-ink">
                                    {guide.realWorldExample.scenarioTitle}
                                  </h3>
                                </div>
                              </div>
                              <span className="rounded-full border border-accent/20 bg-surface px-2.5 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                                {guide.realWorldExample.contextBadge}
                              </span>
                            </div>
                            <div className="space-y-3 p-4">
                              <p className="text-[12.5px] leading-relaxed text-ink">
                                {guide.realWorldExample.story}
                              </p>
                              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-2.5 dark:border-emerald-800/50 dark:bg-emerald-950/35">
                                <p className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                  Operational Result
                                </p>
                                <p className="mt-0.5 text-[12px] leading-relaxed text-emerald-950 dark:text-emerald-100">
                                  {guide.realWorldExample.outcome}
                                </p>
                              </div>
                            </div>
                          </section>
                        </motion.div>
                      ) : null}

                      {/* TAB 2: STEP-BY-STEP FLOW */}
                      {activeTab === "steps" ? (
                        <motion.div
                          key="tab-steps"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-4"
                        >
                          <div className="flex items-center justify-between rounded-2xl border border-line bg-bg/60 px-4 py-3">
                            <div className="flex items-center gap-2">
                              <Compass className="h-4 w-4 text-accent" />
                              <span className="text-[12.5px] font-semibold text-ink">
                                End-to-End Operational Playbook
                              </span>
                            </div>
                            <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-strong tabular-nums">
                              {guide.steps.length} steps
                            </span>
                          </div>

                          <ol className="relative space-y-3.5 pl-1">
                            {guide.steps.map((s, idx) => {
                              const isLast = idx === guide.steps.length - 1;
                              return (
                                <li key={s.step} className="relative flex items-start gap-3.5">
                                  {/* Connecting Vertical Line */}
                                  {!isLast ? (
                                    <span
                                      aria-hidden="true"
                                      className="absolute top-9 bottom-[-14px] left-[15px] w-[2px] bg-line"
                                    />
                                  ) : null}

                                  {/* Numbered Step Node */}
                                  <span className="relative z-10 grid size-8 shrink-0 place-items-center rounded-full border-2 border-accent bg-surface text-[12px] font-semibold text-accent-strong shadow-2xs tabular-nums">
                                    {s.step}
                                  </span>

                                  {/* Step Card */}
                                  <div className="min-w-0 flex-1 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
                                    <div className="flex items-center justify-between gap-2">
                                      <h3 className="text-[13.5px] font-semibold text-ink">
                                        {s.title}
                                      </h3>
                                      <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                                        Step {s.step}
                                      </span>
                                    </div>
                                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                                      {s.summary}
                                    </p>
                                    {s.tip ? (
                                      <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-accent/20 bg-accent-soft/50 px-3 py-2 text-[11.5px] text-ink">
                                        <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                                        <span>{s.tip}</span>
                                      </div>
                                    ) : null}
                                  </div>
                                </li>
                              );
                            })}
                          </ol>
                        </motion.div>
                      ) : null}

                      {/* TAB 3: EVERY OPTION EXPLAINED */}
                      {activeTab === "options" ? (
                        <motion.div
                          key="tab-options"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-4"
                        >
                          {/* Instant Option Search Bar */}
                          <div className="sticky top-0 z-10 -mx-1 bg-surface/95 px-1 pb-2 backdrop-blur-xs">
                            <div className="relative">
                              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
                              <input
                                type="text"
                                value={optionQuery}
                                onChange={(e) => setOptionQuery(e.target.value)}
                                placeholder="Search any button, tab, toggle, modal, column or field..."
                                aria-label="Search options on this screen"
                                className="h-10 w-full rounded-xl border border-line bg-bg pr-9 pl-9 text-[12.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:bg-surface"
                              />
                              {optionQuery ? (
                                <button
                                  type="button"
                                  onClick={() => setOptionQuery("")}
                                  aria-label="Clear search"
                                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                            <div className="mt-1.5 flex items-center justify-between px-0.5 text-[11px] text-muted">
                              <span>
                                Showing{" "}
                                <strong className="font-semibold text-ink tabular-nums">
                                  {matchedOptionsCount}
                                </strong>{" "}
                                of {totalOptionsCount} documented controls
                              </span>
                              <span>Zero hidden toggles</span>
                            </div>
                          </div>

                          {filteredOptionGroups.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-line bg-bg/50 px-5 py-10 text-center">
                              <Search className="mx-auto h-7 w-7 text-faint" />
                              <p className="mt-2 text-[13px] font-semibold text-ink">
                                No matching options for &ldquo;{optionQuery}&rdquo;
                              </p>
                              <p className="mt-1 text-[12px] text-muted">
                                Try searching for a button name, tab, CSV, filter, or modal.
                              </p>
                              <button
                                type="button"
                                onClick={() => setOptionQuery("")}
                                className="mt-3 inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-surface-muted"
                              >
                                Clear search
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-4">
                              {filteredOptionGroups.map((group) => (
                                <section
                                  key={group.groupTitle}
                                  className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs"
                                >
                                  <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-muted/55 px-4 py-2.5">
                                    <div className="flex items-center gap-2 text-[12px] font-semibold text-ink">
                                      <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-strong">
                                        {getGroupIcon(group.iconKey)}
                                      </span>
                                      <span>{group.groupTitle}</span>
                                    </div>
                                    <span className="rounded-md bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted tabular-nums">
                                      {group.items.length}
                                    </span>
                                  </div>

                                  <div className="divide-y divide-line">
                                    {group.items.map((opt) => (
                                      <div key={opt.name} className="space-y-1.5 px-4 py-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <h4 className="text-[12.5px] font-semibold text-ink">
                                            {opt.name}
                                          </h4>
                                          <span
                                            className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${getOptionKindBadgeClass(opt.kind)}`}
                                          >
                                            {opt.kind}
                                          </span>
                                        </div>
                                        <p className="text-[12px] leading-relaxed text-muted">
                                          {opt.description}
                                        </p>
                                        {opt.permission ? (
                                          <div className="pt-0.5">
                                            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg px-2.5 py-0.5 text-[10.5px] font-medium text-ink-2">
                                              <Shield className="h-3 w-3 text-accent" />
                                              <span>Who can use it: {opt.permission}</span>
                                            </span>
                                          </div>
                                        ) : null}
                                      </div>
                                    ))}
                                  </div>
                                </section>
                              ))}
                            </div>
                          )}
                        </motion.div>
                      ) : null}

                      {/* TAB 4: CONNECTED FLOWS & RBAC */}
                      {activeTab === "flows" ? (
                        <motion.div
                          key="tab-flows"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -6 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-5"
                        >
                          {/* Upstream & Downstream Connected Modules */}
                          <section className="space-y-2.5">
                            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                              <Layers className="h-3.5 w-3.5 text-accent" />
                              <span>Connected Inventory Modules (Click to Jump)</span>
                            </div>

                            <div className="space-y-2.5">
                              {guide.connectedFlows.map((flow) => {
                                const meta = getFlowDirectionMeta(flow.direction);
                                return (
                                  <Link
                                    key={`${flow.direction}-${flow.href}-${flow.title}`}
                                    href={flow.href}
                                    onClick={() => setOpen(false)}
                                    className="group block rounded-2xl border border-line bg-surface p-3.5 shadow-2xs transition hover:-translate-y-0.5 hover:border-accent/45 hover:shadow-md"
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0 space-y-1">
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                                        >
                                          {meta.icon}
                                          <span>{meta.label}</span>
                                        </span>
                                        <h4 className="text-[13.5px] font-semibold text-ink transition group-hover:text-accent">
                                          {flow.title}
                                        </h4>
                                        <p className="text-[12px] leading-relaxed text-muted">
                                          {flow.description}
                                        </p>
                                      </div>
                                      <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted transition group-hover:border-accent/40 group-hover:bg-accent-soft group-hover:text-accent">
                                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                                      </span>
                                    </div>
                                  </Link>
                                );
                              })}
                            </div>
                          </section>

                          {/* Roles & Permissions (RBAC) Summary */}
                          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                            <div className="flex items-center gap-2 border-b border-line bg-surface-muted/55 px-4 py-3">
                              <span className="grid size-6 place-items-center rounded-lg bg-accent-soft text-accent-strong">
                                <ShieldCheck className="h-3.5 w-3.5" />
                              </span>
                              <div>
                                <h3 className="text-[12.5px] font-semibold text-ink">
                                  Roles &amp; Permissions Summary (RBAC)
                                </h3>
                                <p className="text-[11px] text-muted">
                                  Who can view, edit, approve, or post actions on this page
                                </p>
                              </div>
                            </div>
                            <div className="divide-y divide-line">
                              {guide.rbacSummary.map((entry) => (
                                <div key={entry.role} className="px-4 py-3">
                                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                                    <Shield className="h-3 w-3 text-accent" />
                                    <span>{entry.role}</span>
                                  </div>
                                  <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                                    {entry.access}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </section>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>

                  {/* Drawer Footer */}
                  <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface-muted/40 px-5 py-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentTabIndex <= 0}
                        onClick={() => {
                          if (currentTabIndex > 0) {
                            setActiveTab(DRAWER_TABS[currentTabIndex - 1].id);
                          }
                        }}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-40"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        <span>Prev</span>
                      </button>
                      <button
                        type="button"
                        disabled={currentTabIndex >= DRAWER_TABS.length - 1}
                        onClick={() => {
                          if (currentTabIndex < DRAWER_TABS.length - 1) {
                            setActiveTab(DRAWER_TABS[currentTabIndex + 1].id);
                          }
                        }}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-40"
                      >
                        <span>Next</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span className="hidden text-[11px] text-faint sm:inline">
                        Press <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">Esc</kbd> to close
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpen(false)}
                        className="inline-flex h-8 cursor-pointer items-center rounded-lg bg-accent px-3.5 text-[12px] font-semibold text-accent-ink shadow-2xs transition hover:opacity-95"
                      >
                        Got it
                      </button>
                    </div>
                  </div>
                </motion.aside>
              </div>
            ) : null}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title="Feature Guide & Playbook"
        aria-label={`Open Feature Guide & Playbook for ${guide.title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`group relative inline-flex cursor-pointer items-center justify-center border border-line bg-surface text-ink shadow-2xs transition-all duration-150 hover:border-accent/55 hover:bg-accent-soft/65 hover:text-accent-strong hover:shadow-sm active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          compact
            ? "size-9 rounded-full"
            : "h-9 gap-1.5 rounded-full px-3 text-[12.5px] font-semibold"
        } ${className}`}
      >
        <span className="relative grid place-items-center text-ink transition-colors group-hover:text-accent">
          <IncognitoGuideIcon size={compact ? 18 : 17} />
        </span>
        {!compact ? <span className="leading-none">Guide</span> : null}
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent ring-2 ring-surface transition-transform group-hover:scale-110"
        />
      </button>
      {drawerPortal}
    </>
  );
}

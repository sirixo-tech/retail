"use client";

import { AlertTriangle, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface UnsavedChangesContextValue {
  isDirty: boolean;
  pageLabel: string;
  setDirty: (dirty: boolean, label?: string) => void;
  markClean: () => void;
}

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>({
  isDirty: false,
  pageLabel: "this page",
  setDirty: () => {},
  markClean: () => {},
});

/**
 * Explicit hook for pages with state-driven forms (e.g., Settings, Printer Setup, Editors).
 * Registers dirty state with the global UnsavedChangesProvider so navigating away shows
 * the "Leave without saving?" confirmation modal.
 */
export function useUnsavedChanges(isDirty: boolean, pageLabel?: string) {
  const ctx = useContext(UnsavedChangesContext);
  useEffect(() => {
    ctx.setDirty(isDirty, pageLabel);
    return () => {
      ctx.setDirty(false);
    };
  }, [isDirty, pageLabel, ctx.setDirty]);
  return { markClean: ctx.markClean };
}

/**
 * Helper to determine if an input element is a search/filter control (should NOT trigger unsaved warning).
 */
function isFilterOrSearchControl(el: HTMLElement): boolean {
  if (el.dataset.ignoreDirty === "true") return true;
  if (el.closest("[data-ignore-dirty='true']")) return true;
  if (el.closest("[role='search']")) return true;
  const input = el as HTMLInputElement;
  if (input.type === "search") return true;
  const placeholder = (input.placeholder || "").toLowerCase();
  const aria = (el.getAttribute("aria-label") || "").toLowerCase();
  if (
    placeholder.includes("search") ||
    placeholder.includes("filter") ||
    aria.includes("search") ||
    aria.includes("filter") ||
    aria.includes("switch") ||
    aria.includes("preview order")
  ) {
    return true;
  }
  // Only auto-track inputs inside an explicit <form> or [data-unsaved-scope]
  if (!el.closest("form") && !el.closest("[data-unsaved-scope]")) {
    return false;
  }
  return false;
}

/**
 * Global Unsaved Changes Guard Provider (matches Image 1).
 * Mount once inside AppShell so every Super Admin and Tenant Console page automatically
 * protects users from losing edits on in-app link clicks, browser back, or tab close.
 */
export function UnsavedChangesProvider({
  children,
  defaultPageLabel,
}: {
  children: ReactNode;
  defaultPageLabel?: string;
}) {
  const [explicitDirty, setExplicitDirty] = useState(false);
  const [autoDirty, setAutoDirty] = useState(false);
  const [label, setLabel] = useState<string>(defaultPageLabel || "this page");
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const bypassRef = useRef(false);

  const isDirty = explicitDirty || autoDirty;

  const setDirty = useCallback((dirty: boolean, nextLabel?: string) => {
    setExplicitDirty(dirty);
    if (nextLabel) setLabel(nextLabel);
    if (!dirty) setAutoDirty(false);
  }, []);

  const markClean = useCallback(() => {
    setExplicitDirty(false);
    setAutoDirty(false);
  }, []);

  // Auto-detect edits inside <form> or [data-unsaved-scope] elements, and auto-clear on submit
  useEffect(() => {
    function handleInput(e: Event) {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return;
      const inEditableContainer = Boolean(target.closest("form") || target.closest("[data-unsaved-scope]"));
      if (!inEditableContainer) return;
      if (isFilterOrSearchControl(target)) return;
      const scope = target.closest("[data-unsaved-scope]") as HTMLElement | null;
      const scopeLabel = scope?.dataset.unsavedLabel || defaultPageLabel || document.querySelector("main h1")?.textContent?.trim() || "this page";
      setLabel(scopeLabel);
      setAutoDirty(true);
    }

    function handleSubmit() {
      setAutoDirty(false);
      setExplicitDirty(false);
    }

    document.addEventListener("input", handleInput, true);
    document.addEventListener("change", handleInput, true);
    document.addEventListener("submit", handleSubmit, true);
    return () => {
      document.removeEventListener("input", handleInput, true);
      document.removeEventListener("change", handleInput, true);
      document.removeEventListener("submit", handleSubmit, true);
    };
  }, [defaultPageLabel]);

  // 1. Browser tab close / reload guard
  useEffect(() => {
    if (!isDirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (bypassRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  // 2. Capture-phase in-app link click interception (Next.js <Link> & <a>)
  useEffect(() => {
    if (!isDirty) return;

    function onDocumentClick(e: MouseEvent) {
      if (bypassRef.current) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
        return;
      }

      try {
        const nextUrl = new URL(anchor.href, window.location.href);
        if (nextUrl.pathname === window.location.pathname && nextUrl.search === window.location.search) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setPendingHref(nextUrl.pathname + nextUrl.search + nextUrl.hash);
      } catch {
        // Ignore malformed URLs
      }
    }

    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, [isDirty]);

  function handleConfirmLeave() {
    const target = pendingHref;
    bypassRef.current = true;
    setExplicitDirty(false);
    setAutoDirty(false);
    setPendingHref(null);
    if (target) {
      window.location.assign(target);
    }
    setTimeout(() => {
      bypassRef.current = false;
    }, 300);
  }

  return (
    <UnsavedChangesContext.Provider value={{ isDirty, pageLabel: label, setDirty, markClean }}>
      {children}

      {/* Leave Without Saving Modal (Matches Image 1) */}
      {pendingHref !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-without-saving-title"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
          onClick={() => setPendingHref(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[400px] rounded-2xl border border-line bg-surface p-6 text-center shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setPendingHref(null)}
              aria-label="Close dialog"
              className="absolute right-4 top-4 inline-flex size-8 items-center justify-center rounded-full bg-surface-muted/70 text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <X size={15} />
            </button>

            <div className="mx-auto grid size-12 place-items-center rounded-full bg-amber-50 text-amber-500 ring-8 ring-amber-50/60 dark:bg-amber-950/50 dark:text-amber-400 dark:ring-amber-950/30">
              <AlertTriangle size={22} strokeWidth={2} />
            </div>

            <h2
              id="leave-without-saving-title"
              className="mt-4 text-[17px] font-semibold tracking-tight text-ink"
            >
              Leave without saving?
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              You have unsaved changes in <span className="font-medium text-ink">{label}</span>. They will be lost if you leave this page.
            </p>

            <div className="mt-6 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setPendingHref(null)}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink transition hover:bg-surface-muted cursor-pointer"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={handleConfirmLeave}
                className="inline-flex h-10 items-center justify-center rounded-xl bg-amber-500 px-4 text-[13px] font-semibold text-white shadow-xs transition hover:bg-amber-600 cursor-pointer"
              >
                Leave page
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </UnsavedChangesContext.Provider>
  );
}

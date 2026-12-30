"use client";

import { useEffect, useRef, useState } from "react";
import { notify } from "./toast";

interface GoogleConfig {
  enabled_for_customers: boolean;
  one_tap_enabled?: boolean;
  enabled_for_staff: boolean;
  web_client_id: string | null;
  staff_web_client_id: string | null;
}

export interface GoogleSignInButtonProps {
  scope: "staff" | "platform" | "customer";
  storeSlug?: string;
  enableOneTap?: boolean;
  rememberMe?: boolean;
  onSuccess?: (payload: any) => void;
  className?: string;
}

export interface GoogleOneTapPromptProps {
  storeSlug?: string;
  isSignedIn?: boolean;
  onSuccess?: (payload: any) => void;
}

function loadGisScript(onReady: () => void): () => void {
  if ((window as any).google?.accounts?.id) {
    onReady();
    return () => {};
  }

  const existing = document.getElementById("selfx-google-gis");
  if (existing) {
    existing.addEventListener("load", onReady);
    return () => existing.removeEventListener("load", onReady);
  }

  const script = document.createElement("script");
  script.id = "selfx-google-gis";
  script.src = "https://accounts.google.com/gsi/client";
  script.async = true;
  script.defer = true;
  script.onload = onReady;
  document.head.appendChild(script);
  return () => script.removeEventListener("load", onReady);
}

/**
 * A11 + Item 12: Conditional "Continue with Google" button + optional Google One Tap.
 * Renders ONLY when Google Login is enabled for the requested scope in Platform Admin.
 */
export function GoogleSignInButton({
  scope,
  storeSlug,
  enableOneTap = false,
  rememberMe = false,
  onSuccess,
  className = "",
}: GoogleSignInButtonProps) {
  const [clientId, setClientId] = useState<string | null>(null);
  const [oneTapActive, setOneTapActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const btnRef = useRef<HTMLDivElement>(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const rememberMeRef = useRef(rememberMe);
  rememberMeRef.current = rememberMe;

  useEffect(() => {
    let active = true;
    fetch("/api/v1/public/auth/google-config", {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!active) return;
        const cfg = (body?.data ?? body) as GoogleConfig | null;
        if (!cfg) {
          setClientId(null);
          setOneTapActive(false);
          return;
        }
        const isStaffScope = scope === "staff" || scope === "platform";
        const enabled = isStaffScope ? cfg.enabled_for_staff === true : cfg.enabled_for_customers === true;
        const cid = String(
          (isStaffScope ? cfg.staff_web_client_id || cfg.web_client_id : cfg.web_client_id) || "",
        ).trim();
        if (enabled && cid) {
          setClientId(cid);
          setOneTapActive(scope === "customer" && cfg.one_tap_enabled === true && enableOneTap);
        } else {
          setClientId(null);
          setOneTapActive(false);
        }
      })
      .catch(() => {
        if (!active) return;
        setClientId(null);
        setOneTapActive(false);
      });
    return () => {
      active = false;
    };
  }, [scope, enableOneTap]);

  useEffect(() => {
    if (!clientId || !btnRef.current) return;

    const initGis = () => {
      const g = (window as any).google?.accounts?.id;
      if (!g || !btnRef.current) return;
      g.initialize({
        client_id: clientId,
        auto_select: oneTapActive,
        cancel_on_tap_outside: true,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) return;
          setBusy(true);
          try {
            const res = await fetch("/api/v1/auth/google/verify", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json", Accept: "application/json" },
              body: JSON.stringify({
                id_token: response.credential,
                scope,
                ...(storeSlug ? { slug: storeSlug } : {}),
                ...(rememberMeRef.current ? { remember_me: true } : {}),
              }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
              notify.error(json?.error?.message || "Google sign-in failed.");
              return;
            }
            notify.ok("Signed in with Google.");
            onSuccessRef.current?.(json?.data ?? json);
          } catch {
            notify.error("Network error during Google sign-in.");
          } finally {
            setBusy(false);
          }
        },
      });
      btnRef.current.innerHTML = "";
      g.renderButton(btnRef.current, {
        theme: "outline",
        size: "large",
        width: btnRef.current.offsetWidth || 320,
        text: "continue_with",
        shape: "rectangular",
      });
      if (oneTapActive) {
        try {
          g.prompt();
        } catch {
          // One Tap prompt may be suppressed by browser cooldown / FedCM state
        }
      }
    };

    return loadGisScript(initGis);
  }, [clientId, scope, storeSlug, oneTapActive]);

  if (!clientId) return null;

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="relative flex items-center justify-center">
        <div className="w-full border-t border-line" />
        <span className="bg-surface px-3 text-[11px] font-medium uppercase tracking-wider text-muted">
          or
        </span>
        <div className="w-full border-t border-line" />
      </div>
      <div
        ref={btnRef}
        className={`flex min-h-[42px] w-full items-center justify-center ${busy ? "opacity-60 pointer-events-none" : ""}`}
      />
    </div>
  );
}

/**
 * Headless Google One Tap prompt for online storefront returning guests (Item 12).
 * Automatically invokes `google.accounts.id.prompt()` when enabled in Platform Admin
 * and the guest is not yet signed in.
 */
export function GoogleOneTapPrompt({
  storeSlug,
  isSignedIn = false,
  onSuccess,
}: GoogleOneTapPromptProps) {
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const promptedRef = useRef(false);

  useEffect(() => {
    if (isSignedIn || promptedRef.current) return;
    let active = true;

    fetch("/api/v1/public/auth/google-config", {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!active || isSignedIn) return;
        const cfg = (body?.data ?? body) as GoogleConfig | null;
        if (!cfg?.enabled_for_customers || !cfg?.one_tap_enabled || !cfg?.web_client_id) return;

        promptedRef.current = true;
        loadGisScript(() => {
          if (!active || isSignedIn) return;
          const g = (window as any).google?.accounts?.id;
          if (!g) return;
          g.initialize({
            client_id: cfg.web_client_id,
            auto_select: true,
            cancel_on_tap_outside: true,
            callback: async (response: { credential?: string }) => {
              if (!response?.credential) return;
              try {
                const res = await fetch("/api/v1/auth/google/verify", {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json", Accept: "application/json" },
                  body: JSON.stringify({
                    id_token: response.credential,
                    scope: "customer",
                    ...(storeSlug ? { slug: storeSlug } : {}),
                  }),
                });
                const json = await res.json().catch(() => ({}));
                if (res.ok) {
                  notify.ok("Signed in automatically with Google One Tap.");
                  onSuccessRef.current?.(json?.data ?? json);
                }
              } catch {
                // ignore transient network errors on background One Tap
              }
            },
          });
          try {
            g.prompt();
          } catch {
            // ignore browser One Tap cooldown errors
          }
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [storeSlug, isSignedIn]);

  return null;
}

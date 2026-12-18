"use client";

import { useEffect } from "react";

const CURRENT_SW_CACHE_PREFIX = "selfx-storefront-v1";

/**
 * Registers the versioned storefront PWA service worker and cleans up stale
 * cache buckets from older deploys.
 */
export function StorefrontPwaRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("caches" in window) {
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter(
                (key) =>
                  key.startsWith("selfx-storefront-") &&
                  !key.startsWith(CURRENT_SW_CACHE_PREFIX),
              )
              .map((key) => caches.delete(key)),
          ),
        )
        .catch(() => {});
    }

    if ("serviceWorker" in navigator) {
      const register = () => {
        navigator.serviceWorker
          .register("/sw.js", { scope: "/" })
          .catch(() => {
            // Silently ignore on unsupported/incognito origins
          });
      };

      if (document.readyState === "complete") {
        register();
      } else {
        window.addEventListener("load", register, { once: true });
        return () => window.removeEventListener("load", register);
      }
    }
  }, []);

  return null;
}

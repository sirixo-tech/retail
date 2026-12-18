"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";
import "./globals.css";

export default function StorefrontGlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "storefront",
      boundary: "global-error",
      level: "fatal",
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang="en" data-accent="orange">
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">
        <ErrorView
          accent="orange"
          portalLabel="Online Store"
          title="Storefront encountered a critical error"
          description="We could not finish rendering the store right now. Try again or reload the page."
          errorDigest={error.digest}
          onRetry={reset}
          homeHref="/"
          homeLabel="Explore Stores"
        />
      </body>
    </html>
  );
}

"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";
import "./globals.css";

export default function AdminGlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "admin",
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
          portalLabel="Platform Admin"
          title="Platform Admin encountered a critical error"
          description="The admin workspace could not finish loading. Retry below or reload the page to recover your session."
          errorDigest={error.digest}
          onRetry={reset}
          homeHref="/superadmin"
          homeLabel="Platform Dashboard"
        />
      </body>
    </html>
  );
}

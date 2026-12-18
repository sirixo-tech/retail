"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";
import "./globals.css";

export default function ConsoleGlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "console",
      boundary: "global-error",
      level: "fatal",
      digest: error.digest,
    });
  }, [error]);

  return (
    <html lang="en" data-accent="violet">
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">
        <ErrorView
          accent="violet"
          portalLabel="Store Console"
          title="Store Console encountered a critical error"
          description="Something prevented the workspace from rendering. Click Try Again or Reload Page to restore your session."
          errorDigest={error.digest}
          onRetry={reset}
          homeHref="/"
          homeLabel="Store Dashboard"
        />
      </body>
    </html>
  );
}

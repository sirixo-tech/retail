"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "admin",
      boundary: "error",
      digest: error.digest,
    });
  }, [error]);

  return (
    <ErrorView
      accent="orange"
      portalLabel="Platform Admin"
      title="Something went wrong in Platform Admin"
      description="An unexpected error interrupted this screen. Retry the view or return to the Platform Dashboard."
      errorDigest={error.digest}
      onRetry={reset}
      homeHref="/superadmin"
      homeLabel="Platform Dashboard"
    />
  );
}

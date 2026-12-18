"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";

export default function StorefrontError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "storefront",
      boundary: "error",
      digest: error.digest,
    });
  }, [error]);

  return (
    <ErrorView
      accent="orange"
      portalLabel="Online Store"
      title="Unable to display this store page"
      description="Something went wrong while loading this storefront view. Please try again or return to browse stores."
      errorDigest={error.digest}
      onRetry={reset}
      homeHref="/"
      homeLabel="Explore Stores"
    />
  );
}

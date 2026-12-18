"use client";

import { ErrorView, captureException } from "@selfx/ui";
import { useEffect } from "react";

export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureException(error, {
      app: "console",
      boundary: "error",
      digest: error.digest,
    });
  }, [error]);

  return (
    <ErrorView
      accent="violet"
      portalLabel="Store Console"
      title="We hit an unexpected snag"
      description="This store screen encountered a runtime error. Retry to recover without losing your active session, or head back to the dashboard."
      errorDigest={error.digest}
      onRetry={reset}
      homeHref="/"
      homeLabel="Store Dashboard"
    />
  );
}

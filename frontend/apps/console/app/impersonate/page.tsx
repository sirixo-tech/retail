"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

const started = new Set<string>();

function AcceptTicket() {
  const params = useSearchParams();
  const [message, setMessage] = useState("Opening the store");

  useEffect(() => {
    const hashParams =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.hash.replace(/^#/, ""))
        : null;
    const ticket = (hashParams?.get("ticket") || params.get("ticket") || "").trim();
    if (!ticket) {
      setMessage("This viewing link is missing.");
      return;
    }
    if (typeof window !== "undefined" && (window.location.hash || window.location.search)) {
      window.history.replaceState(null, "", "/impersonate");
    }
    if (started.has(ticket)) return;
    started.add(ticket);
    void (async () => {
      const readXsrf = () =>
        decodeURIComponent(
          document.cookie
            .split("; ")
            .find((row) => row.startsWith("XSRF-TOKEN="))
            ?.slice("XSRF-TOKEN=".length) ?? "",
        );
      let token = readXsrf();
      if (!token) {
        await fetch("/api/v1/health", { credentials: "include" }).catch(() => undefined);
        token = readXsrf();
      }
      const response = await fetch("/api/v1/auth/impersonation/accept", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": token },
        body: JSON.stringify({ ticket }),
      });
      if (!response.ok) {
        started.delete(ticket);
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        setMessage(
          body?.error?.message ||
            "That viewing link has expired or requires your active administrator session. Go back and choose View again.",
        );
        return;
      }
      window.location.replace("/");
    })();
  }, [params]);

  return <main className="grid min-h-screen place-items-center bg-bg text-sm text-muted">{message}</main>;
}

export default function ImpersonatePage() {
  return (
    <Suspense fallback={<main className="grid min-h-screen place-items-center bg-bg text-sm text-muted">Opening the store</main>}>
      <AcceptTicket />
    </Suspense>
  );
}

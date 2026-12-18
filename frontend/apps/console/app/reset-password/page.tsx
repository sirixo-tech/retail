"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

function ResetPasswordRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const target = new URLSearchParams();
    target.set("view", "reset");
    const token = searchParams.get("token")?.trim();
    const email = searchParams.get("email")?.trim();
    if (token) target.set("token", token);
    if (email) target.set("email", email);
    router.replace(`/login?${target.toString()}`);
  }, [router, searchParams]);

  return (
    <main className="grid min-h-screen w-full place-items-center bg-bg px-4 text-sm text-muted">
      Redirecting to password reset...
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-screen w-full place-items-center bg-bg px-4 text-sm text-muted">
          Redirecting to password reset...
        </main>
      }
    >
      <ResetPasswordRedirect />
    </Suspense>
  );
}


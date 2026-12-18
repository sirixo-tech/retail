"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function ForgotPasswordPage() {
  const router = useRouter();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const target = new URLSearchParams();
    target.set("view", "forgot");
    const email = params.get("email")?.trim();
    if (email) target.set("email", email);
    router.replace(`/login?${target.toString()}`);
  }, [router]);

  return (
    <main className="grid min-h-screen w-full place-items-center bg-bg px-4 text-sm text-muted">
      Redirecting to password recovery...
    </main>
  );
}


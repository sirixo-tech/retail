"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function HrmIndexRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/hrm/employees");
  }, [router]);

  return (
    <div className="p-10 text-center text-xs text-muted">
      Redirecting to HRM &rarr; Employees...
    </div>
  );
}

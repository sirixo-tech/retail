"use client";

import { useParams } from "next/navigation";
import { HrmWorkspace, type HrmSectionKey } from "../HrmWorkspace";

const VALID_SECTIONS: HrmSectionKey[] = [
  "company",
  "departments",
  "designations",
  "office-shift",
  "employees",
  "attendance",
  "leave-request",
  "holidays",
  "payroll",
  "contracts",
  "staff-qr",
];

export default function HrmSectionPage() {
  const params = useParams<{ section?: string }>();
  const raw = String(params?.section || "company");
  const section: HrmSectionKey = (VALID_SECTIONS.includes(raw as HrmSectionKey) ? raw : "company") as HrmSectionKey;

  return <HrmWorkspace section={section} />;
}

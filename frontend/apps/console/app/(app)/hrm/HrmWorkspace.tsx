"use client";

import { PageHeader, notify as globalNotify } from "@selfx/ui";
import {
  Briefcase,
  Building2,
  Calendar,
  Clock,
  DollarSign,
  FileText,
  Layers,
  QrCode,
  Shield,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { HrmCompPanels } from "./HrmCompPanels";
import { HrmOrgPanels } from "./HrmOrgPanels";
import { HrmPeoplePanels } from "./HrmPeoplePanels";
import { StaffQrPosterView } from "./StaffQrPosterModal";

export type HrmSectionKey =
  | "company"
  | "departments"
  | "designations"
  | "office-shift"
  | "employees"
  | "attendance"
  | "leave-request"
  | "holidays"
  | "payroll"
  | "contracts"
  | "staff-qr";

export type HrmOverview = {
  companies_count: number;
  departments_count: number;
  designations_count: number;
  shifts_count: number;
  active_employees_count: number;
  total_employees_count: number;
  present_today_count: number;
  pending_leave_requests_count: number;
  upcoming_holidays_count: number;
  latest_payroll_paise: number;
  active_contracts_count: number;
};

export type HrmCompany = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  country?: string | null;
  city?: string | null;
  address?: string | null;
  registration_no?: string | null;
  status: string;
};

export type HrmDepartment = {
  id: string;
  company_id?: string | null;
  company_name?: string | null;
  name: string;
  code?: string | null;
  description?: string | null;
  status: string;
};

export type HrmDesignation = {
  id: string;
  company_id?: string | null;
  department_id?: string | null;
  company_name?: string | null;
  department_name?: string | null;
  name: string;
  description?: string | null;
  status: string;
};

export type HrmShift = {
  id: string;
  company_id?: string | null;
  company_name?: string | null;
  name: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  min_shift_minutes?: number | null;
  early_clockout_grace_minutes?: number;
  lock_clockout_until_shift_end?: boolean;
  weekly_schedule: string[];
  status: string;
};

export type HrmEmployee = {
  id: string;
  user_id?: string | null;
  employee_code: string;
  first_name: string;
  last_name?: string | null;
  email: string;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: string | null;
  joining_date?: string | null;
  company_id?: string | null;
  department_id?: string | null;
  designation_id?: string | null;
  office_shift_id?: string | null;
  store_id?: string | null;
  role_name?: string | null;
  role_assigned?: boolean;
  employment_type: string;
  base_salary_paise: number;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  bank_name?: string | null;
  bank_account_no?: string | null;
  bank_ifsc?: string | null;
  gov_id_number?: string | null;
  portal_password_changed?: boolean;
  portal_enabled: boolean;
  status: string;
  company_name?: string | null;
  department_name?: string | null;
  designation_name?: string | null;
  office_shift_name?: string | null;
  store_name?: string | null;
};

export type StoreOption = { id: string; name: string; code: string; is_default?: boolean };

export function hrmCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function formatInr(paise: number | null | undefined): string {
  const val = (paise ?? 0) / 100;
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function hrmStatusPillClass(status?: string | null): string {
  const s = String(status || "").toLowerCase();
  if (s === "active" || s === "present" || s === "approved" || s === "paid") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300";
  }
  if (s === "on_leave" || s === "approved_leave") {
    return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300";
  }
  if (s === "late" || s === "half_day" || s === "pending" || s === "draft" || s === "expired") {
    return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300";
  }
  if (s === "inactive" || s === "terminated" || s === "absent" || s === "rejected") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300";
  }
  return "border-line bg-surface-muted text-muted";
}

const SECTION_META: Record<HrmSectionKey, { label: string; desc: string; icon: ReactNode }> = {
  company: {
    label: "Company",
    desc: "Manage employer legal entities and registered company profiles.",
    icon: <Building2 size={20} />,
  },
  departments: {
    label: "Departments",
    desc: "Organize retail teams across store operations, warehouse, finance, and support.",
    icon: <Layers size={20} />,
  },
  designations: {
    label: "Designations",
    desc: "Define job titles and reporting hierarchy across company departments.",
    icon: <Briefcase size={20} />,
  },
  "office-shift": {
    label: "Office Shift",
    desc: "Configure shift timings, grace periods, and weekly working schedules.",
    icon: <Clock size={20} />,
  },
  employees: {
    label: "Employees",
    desc: "Onboard staff with HR details and assign Console/POS roles in Team → Staff.",
    icon: <Users size={20} />,
  },
  attendance: {
    label: "Attendance",
    desc: "Review branch Store Staff QR clock-ins and record manual shift attendance adjustments.",
    icon: <Clock size={20} />,
  },
  "leave-request": {
    label: "Leave Request",
    desc: "Approve or reject staff leave applications submitted via Store Staff QR and manage leave quotas.",
    icon: <Calendar size={20} />,
  },
  holidays: {
    label: "Holidays",
    desc: "Publish mandatory and optional store holidays across your branches.",
    icon: <Calendar size={20} />,
  },
  payroll: {
    label: "Payroll",
    desc: "Generate monthly payroll from attendance & unpaid leaves, adjust allowances, and issue payslips.",
    icon: <DollarSign size={20} />,
  },
  contracts: {
    label: "Contracts",
    desc: "Maintain employment contracts, probation terms, and compensation agreements.",
    icon: <FileText size={20} />,
  },
  "staff-qr": {
    label: "Staff Check-In QR",
    desc: "Branch-gated staff attendance, leave requests, and payslips — display inside your store.",
    icon: <QrCode size={20} />,
  },
};

export function HrmWorkspace({ section }: { section: HrmSectionKey }) {
  const [companies, setCompanies] = useState<HrmCompany[]>([]);
  const [departments, setDepartments] = useState<HrmDepartment[]>([]);
  const [designations, setDesignations] = useState<HrmDesignation[]>([]);
  const [shifts, setShifts] = useState<HrmShift[]>([]);
  const [employees, setEmployees] = useState<HrmEmployee[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [activeStoreId, setActiveStoreId] = useState("");
  const [canManage, setCanManage] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const notify = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    if (kind === "err") globalNotify.error(text);
    else globalNotify.success(text);
  }, []);

  const reloadRefs = useCallback(async () => {
    setLoadError(null);
    try {
      const [meRes, compRes, deptRes, desRes, shRes, empRes, stRes] = await Promise.all([
        fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
        fetch("/api/v1/hrm/companies", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/hrm/departments", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/hrm/designations", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/hrm/shifts", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/hrm/employees", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
      ]);

      if (meRes && meRes.ok) {
        const meBody = await meRes.json().catch(() => null);
        const me = meBody?.data ?? meBody;
        const perms: string[] = Array.isArray(me?.permissions) ? me.permissions : [];
        const isOwner = Boolean(me?.is_owner || me?.role === "owner" || perms.includes("*"));
        setCanManage(isOwner || perms.includes("hrm.manage") || perms.includes("staff.manage"));
      }

      const errors: string[] = [];
      async function readErr(res: Response, fallback: string) {
        const b = await res.json().catch(() => null);
        errors.push(b?.error?.message || b?.message || fallback);
      }

      if (compRes.ok) {
        const b = await compRes.json();
        setCompanies(Array.isArray(b?.data) ? b.data : []);
      } else {
        await readErr(compRes, "Failed to load companies.");
      }
      if (deptRes.ok) {
        const b = await deptRes.json();
        setDepartments(Array.isArray(b?.data) ? b.data : []);
      } else {
        await readErr(deptRes, "Failed to load departments.");
      }
      if (desRes.ok) {
        const b = await desRes.json();
        setDesignations(Array.isArray(b?.data) ? b.data : []);
      } else {
        await readErr(desRes, "Failed to load designations.");
      }
      if (shRes.ok) {
        const b = await shRes.json();
        setShifts(Array.isArray(b?.data) ? b.data : []);
      } else {
        await readErr(shRes, "Failed to load shifts.");
      }
      if (empRes.ok) {
        const b = await empRes.json();
        setEmployees(Array.isArray(b?.data) ? b.data : []);
      } else {
        await readErr(empRes, "Failed to load employees.");
      }
      if (stRes.ok) {
        const b = await stRes.json();
        const loadedStores: StoreOption[] = b?.data?.stores ?? [];
        setStores(loadedStores);
        setActiveStoreId((prev) => {
          if (prev && loadedStores.some((s) => s.id === prev)) return prev;
          return (loadedStores.find((s) => s.is_default) ?? loadedStores[0])?.id ?? "";
        });
      }

      if (errors.length > 0) {
        setLoadError(errors[0]);
      }
    } catch {
      setLoadError("Network error while loading HRM data.");
    }
  }, []);

  useEffect(() => {
    void reloadRefs();
  }, [reloadRefs]);

  const meta = SECTION_META[section] ?? SECTION_META.company;
  const activeStore = stores.find((s) => s.id === activeStoreId) ?? stores[0];

  return (
    <div className="space-y-5">
      <PageHeader
        icon={meta.icon}
        title={section === "staff-qr" ? "Store Staff Check-In QR Poster" : `HRM · ${meta.label}`}
        description={meta.desc}
        actions={
          <>
            <Link
              href="/staff"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
            >
              <Shield size={14} className="text-muted" />
              Team &amp; Permissions
            </Link>
            {section !== "staff-qr" ? (
              <Link
                href="/hrm/staff-qr"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <QrCode size={14} />
                Store Staff QR
              </Link>
            ) : null}
          </>
        }
      />

      {loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {loadError}
        </div>
      ) : null}

      {/* Active Section Panel */}
      {section === "company" ||
      section === "departments" ||
      section === "designations" ||
      section === "office-shift" ? (
        <HrmOrgPanels
          section={section}
          companies={companies}
          departments={departments}
          designations={designations}
          shifts={shifts}
          canManage={canManage}
          onReload={reloadRefs}
          notify={notify}
        />
      ) : null}

      {section === "employees" || section === "attendance" || section === "leave-request" ? (
        <HrmPeoplePanels
          section={section}
          companies={companies}
          departments={departments}
          designations={designations}
          shifts={shifts}
          employees={employees}
          stores={stores}
          canManage={canManage}
          onReload={reloadRefs}
          notify={notify}
        />
      ) : null}

      {section === "holidays" || section === "payroll" || section === "contracts" ? (
        <HrmCompPanels
          section={section}
          companies={companies}
          departments={departments}
          employees={employees}
          canManage={canManage}
          onReload={reloadRefs}
          notify={notify}
        />
      ) : null}

      {section === "staff-qr" ? (
        activeStore ? (
          <StaffQrPosterView
            storeId={activeStore.id}
            storeName={activeStore.name}
            storeCode={activeStore.code}
            stores={stores}
            canManage={canManage}
            onChangeStore={(id) => setActiveStoreId(id)}
            active
          />
        ) : (
          <div className="rounded-3xl border border-line bg-surface p-10 text-center text-sm text-muted">
            Create an active store branch first to generate a Store Staff Check-In QR poster.
          </div>
        )
      ) : null}
    </div>
  );
}

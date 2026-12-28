"use client";

import { formatTimeIST, parseServerDate, todayDateIST } from "@selfx/types";
import {
  confirmAction,
  DatePicker,
  FilterControlsRow,
  FilterPanel,
  FilterSearchRow,
  FilterSegmentedTabs,
  FilterSummaryBar,
  StatusBadge,
  TimePicker,
} from "@selfx/ui";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit2,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Plus,
  QrCode,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatInr,
  hrmCsrf,
  hrmStatusPillClass,
  type HrmCompany,
  type HrmDepartment,
  type HrmDesignation,
  type HrmEmployee,
  type HrmShift,
  type StoreOption,
} from "./HrmWorkspace";

function todayIso(): string {
  return todayDateIST();
}

function nowHhMm(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const h = parts.find((p) => p.type === "hour")?.value ?? "09";
    const m = parts.find((p) => p.type === "minute")?.value ?? "00";
    return `${h}:${m}`;
  } catch {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

function formatIsoTimeHhMm(iso?: string | null): string {
  const d = parseServerDate(iso);
  if (!d) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const h = parts.find((p) => p.type === "hour")?.value ?? "00";
    const m = parts.find((p) => p.type === "minute")?.value ?? "00";
    return `${h}:${m}`;
  } catch {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

function formatMinutesCompact(mins?: number | null): string {
  if (mins === null || mins === undefined || !Number.isFinite(Number(mins))) return "";
  const total = Math.max(0, Math.round(Number(mins)));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

type AttendancePolicySettings = {
  store_id: string;
  store_name?: string;
  has_supervisor_pin?: boolean;
  enforce_shift_clockout_lock: boolean;
  default_min_shift_minutes: number;
  early_clockout_grace_minutes: number;
  double_scan_cooldown_seconds: number;
  geofence_enabled: boolean;
  geofence_radius_meters: number;
  auto_checkout_after_shift_hours: number;
};

export function HrmPeoplePanels({
  section,
  companies,
  departments,
  designations,
  shifts,
  employees,
  stores,
  canManage = true,
  onReload,
  onOpenStaffQr,
  notify,
}: {
  section: "employees" | "attendance" | "leave-request";
  companies: HrmCompany[];
  departments: HrmDepartment[];
  designations: HrmDesignation[];
  shifts: HrmShift[];
  employees: HrmEmployee[];
  stores: StoreOption[];
  canManage?: boolean;
  onReload: () => Promise<void>;
  onOpenStaffQr?: () => void;
  notify: (text: string, kind?: "ok" | "err") => void;
}) {
  const [sectionError, setSectionError] = useState<string | null>(null);
  // Employees filters
  const [empSearch, setEmpSearch] = useState("");
  const [empDeptFilter, setEmpDeptFilter] = useState("");
  const [empDesigFilter, setEmpDesigFilter] = useState("");
  const [empBranchFilter, setEmpBranchFilter] = useState("");
  const [empTypeFilter, setEmpTypeFilter] = useState("");
  const [empStatusFilter, setEmpStatusFilter] = useState("");

  // Employee modal state
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<HrmEmployee | null>(null);
  const [saving, setSaving] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [empCode, setEmpCode] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState("male");
  const [joiningDate, setJoiningDate] = useState(() => todayIso());
  const [companyId, setCompanyId] = useState("");
  const [deptId, setDeptId] = useState("");
  const [desigId, setDesigId] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [storeId, setStoreId] = useState("");
  const [empType, setEmpType] = useState("full_time");
  const [empStatus, setEmpStatus] = useState("active");
  const [salaryRupees, setSalaryRupees] = useState("25000");
  const [address, setAddress] = useState("");
  const [emName, setEmName] = useState("");
  const [emPhone, setEmPhone] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAcc, setBankAcc] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");
  const [govId, setGovId] = useState("");
  const [portalEnabled, setPortalEnabled] = useState(true);

  // Reset Password Modal state (explicit password, NEVER DOB)
  const [resetPwdTarget, setResetPwdTarget] = useState<HrmEmployee | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState("");
  const [resetPwdConfirm, setResetPwdConfirm] = useState("");
  const [showResetPwd, setShowResetPwd] = useState(false);
  const [resettingPwd, setResettingPwd] = useState(false);

  // Attendance state & filters
  const [attRows, setAttRows] = useState<any[]>([]);
  const [attSearch, setAttSearch] = useState("");
  const [attDate, setAttDate] = useState("");
  const [attEmpFilter, setAttEmpFilter] = useState("");
  const [attStatusFilter, setAttStatusFilter] = useState("");
  const [attSourceFilter, setAttSourceFilter] = useState("");
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attEmpId, setAttEmpId] = useState("");
  const [attWorkDate, setAttWorkDate] = useState(() => todayIso());
  const [attStatus, setAttStatus] = useState("present");
  const [attIn, setAttIn] = useState("09:00");
  const [attOut, setAttOut] = useState("18:00");
  const [attNotes, setAttNotes] = useState("");

  // Attendance & Clock-Out Policy Settings state
  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyStoreId, setPolicyStoreId] = useState("");
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policy, setPolicy] = useState<AttendancePolicySettings | null>(null);

  // Edit / Clock Out Attendance Modal
  const [editingAtt, setEditingAtt] = useState<any | null>(null);
  const [editAttStatus, setEditAttStatus] = useState("present");
  const [editAttOut, setEditAttOut] = useState("");
  const [editAttNotes, setEditAttNotes] = useState("");

  // Leave state & filters
  const [leaveSubTab, setLeaveSubTab] = useState<"requests" | "types">("requests");
  const [leaveSearch, setLeaveSearch] = useState("");
  const [leaveStatusFilter, setLeaveStatusFilter] = useState("");
  const [leaveTypeFilter, setLeaveTypeFilter] = useState("");
  const [leavePaidFilter, setLeavePaidFilter] = useState("");
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [leaveReqs, setLeaveReqs] = useState<any[]>([]);
  const [ltModalOpen, setLtModalOpen] = useState(false);
  const [editingLt, setEditingLt] = useState<any | null>(null);
  const [ltName, setLtName] = useState("");
  const [ltCode, setLtCode] = useState("");
  const [ltDays, setLtDays] = useState("12");
  const [ltPaid, setLtPaid] = useState(true);
  const [ltDesc, setLtDesc] = useState("");
  const [ltStatus, setLtStatus] = useState("active");
  const [lrModalOpen, setLrModalOpen] = useState(false);
  const [lrEmpId, setLrEmpId] = useState("");
  const [lrTypeId, setLrTypeId] = useState("");
  const [lrStart, setLrStart] = useState(() => todayIso());
  const [lrEnd, setLrEnd] = useState(() => todayIso());
  const [lrHalf, setLrHalf] = useState(false);
  const [lrReason, setLrReason] = useState("");
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const loadAttendancePolicy = useCallback(async (targetStoreId?: string) => {
    setPolicyLoading(true);
    try {
      const qs = targetStoreId ? `?store_id=${encodeURIComponent(targetStoreId)}` : "";
      const res = await fetch(`/api/v1/hrm/attendance-settings${qs}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const b = await res.json().catch(() => null);
      if (res.ok && b?.data) {
        const d = b.data;
        setPolicy({
          store_id: String(d.store_id ?? targetStoreId ?? ""),
          store_name: d.store_name ?? undefined,
          has_supervisor_pin: Boolean(d.has_supervisor_pin),
          enforce_shift_clockout_lock: d.enforce_shift_clockout_lock !== false,
          default_min_shift_minutes: Number(d.default_min_shift_minutes ?? 480),
          early_clockout_grace_minutes: Number(d.early_clockout_grace_minutes ?? 15),
          double_scan_cooldown_seconds: Number(d.double_scan_cooldown_seconds ?? 120),
          geofence_enabled: Boolean(d.geofence_enabled),
          geofence_radius_meters: Number(d.geofence_radius_meters ?? 200),
          auto_checkout_after_shift_hours: Number(d.auto_checkout_after_shift_hours ?? 4),
        });
        if (!targetStoreId && d.store_id) {
          setPolicyStoreId(String(d.store_id));
        }
      } else if (!res.ok) {
        setSectionError(b?.error?.message || b?.message || "Could not load attendance policy settings.");
      }
    } catch {
      setSectionError("Network error while loading attendance policy settings.");
    } finally {
      setPolicyLoading(false);
    }
  }, []);

  const loadSectionData = useCallback(async () => {
    setSectionError(null);
    try {
      if (section === "attendance") {
        const qs = new URLSearchParams();
        if (attDate) qs.set("date", attDate);
        if (attEmpFilter) qs.set("employee_id", attEmpFilter);
        const res = await fetch(`/api/v1/hrm/attendance${qs.toString() ? `?${qs}` : ""}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const b = await res.json().catch(() => null);
        if (res.ok) {
          setAttRows(Array.isArray(b?.data) ? b.data : []);
        } else {
          setSectionError(b?.error?.message || b?.message || "Could not load attendance punches.");
        }
      } else if (section === "leave-request") {
        const [ltRes, lrRes] = await Promise.all([
          fetch("/api/v1/hrm/leave-types", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/hrm/leave-requests", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);
        if (ltRes.ok) {
          const b = await ltRes.json();
          const lts = Array.isArray(b?.data) ? b.data : [];
          setLeaveTypes(lts);
          if (!lrTypeId && lts[0]?.id) setLrTypeId(lts[0].id);
        } else {
          const b = await ltRes.json().catch(() => null);
          setSectionError(b?.error?.message || b?.message || "Could not load leave types.");
        }
        if (lrRes.ok) {
          const b = await lrRes.json();
          setLeaveReqs(Array.isArray(b?.data) ? b.data : []);
        } else {
          const b = await lrRes.json().catch(() => null);
          setSectionError(b?.error?.message || b?.message || "Could not load leave requests.");
        }
      }
    } catch {
      setSectionError("Network error while loading HRM records.");
    }
  }, [section, attDate, attEmpFilter, lrTypeId]);

  useEffect(() => {
    void loadSectionData();
  }, [loadSectionData]);

  useEffect(() => {
    if (section === "attendance") {
      const initialStore = policyStoreId || stores.find((s) => s.is_default)?.id || stores[0]?.id || "";
      if (initialStore && !policyStoreId) setPolicyStoreId(initialStore);
      void loadAttendancePolicy(initialStore || undefined);
    }
  }, [section, policyStoreId, stores, loadAttendancePolicy]);

  async function saveAttendancePolicy(e: FormEvent) {
    e.preventDefault();
    if (!policy) return;
    setPolicySaving(true);
    try {
      const res = await fetch("/api/v1/hrm/attendance-settings", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify({
          store_id: policyStoreId || policy.store_id || undefined,
          enforce_shift_clockout_lock: policy.enforce_shift_clockout_lock,
          default_min_shift_minutes: Math.max(0, Math.min(1440, Number(policy.default_min_shift_minutes) || 0)),
          early_clockout_grace_minutes: Math.max(0, Math.min(180, Number(policy.early_clockout_grace_minutes) || 0)),
          double_scan_cooldown_seconds: Math.max(0, Math.min(3600, Number(policy.double_scan_cooldown_seconds) || 0)),
          geofence_enabled: policy.geofence_enabled,
          geofence_radius_meters: Math.max(25, Math.min(5000, Number(policy.geofence_radius_meters) || 200)),
          auto_checkout_after_shift_hours: Math.max(1, Math.min(24, Number(policy.auto_checkout_after_shift_hours) || 4)),
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify(b?.error?.message || b?.message || "Could not save attendance policy.", "err");
        return;
      }
      if (b?.data) {
        setPolicy((prev) => (prev ? { ...prev, ...b.data } : prev));
      }
      notify("Attendance & clock-out policy saved.");
    } catch {
      notify("Network error while saving attendance policy.", "err");
    } finally {
      setPolicySaving(false);
    }
  }

  function openAddEmployee() {
    setEditingEmp(null);
    setFirstName("");
    setLastName("");
    setEmpCode("");
    setEmail("");
    setPhone("");
    setDob("");
    setGender("male");
    setJoiningDate(todayIso());
    setCompanyId(companies[0]?.id || "");
    setDeptId(departments[0]?.id || "");
    setDesigId(designations[0]?.id || "");
    setShiftId(shifts[0]?.id || "");
    setStoreId(stores[0]?.id || "");
    setEmpType("full_time");
    setEmpStatus("active");
    setSalaryRupees("25000");
    setAddress("");
    setEmName("");
    setEmPhone("");
    setBankName("");
    setBankAcc("");
    setBankIfsc("");
    setGovId("");
    setPortalEnabled(true);
    setEmpModalOpen(true);
  }

  function openEditEmployee(emp: HrmEmployee) {
    setEditingEmp(emp);
    setFirstName(emp.first_name || "");
    setLastName(emp.last_name || "");
    setEmpCode(emp.employee_code || "");
    setEmail(emp.email || "");
    setPhone(emp.phone || "");
    setDob(emp.date_of_birth || "");
    setGender(emp.gender || "male");
    setJoiningDate(emp.joining_date || todayIso());
    setCompanyId(emp.company_id || "");
    setDeptId(emp.department_id || "");
    setDesigId(emp.designation_id || "");
    setShiftId(emp.office_shift_id || "");
    setStoreId(emp.store_id || "");
    setEmpType(emp.employment_type || "full_time");
    setEmpStatus(emp.status || "active");
    setSalaryRupees(String(Math.round((emp.base_salary_paise || 0) / 100)));
    setAddress(emp.address || "");
    setEmName(emp.emergency_contact_name || "");
    setEmPhone(emp.emergency_contact_phone || "");
    setBankName(emp.bank_name || "");
    setBankAcc(emp.bank_account_no || "");
    setBankIfsc(emp.bank_ifsc || "");
    setGovId(emp.gov_id_number || "");
    setPortalEnabled(Boolean(emp.portal_enabled));
    setEmpModalOpen(true);
  }

  async function saveEmployee(e: FormEvent) {
    e.preventDefault();

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        employee_code: empCode.trim() || null,
        first_name: firstName.trim(),
        last_name: lastName.trim() || null,
        email: email.trim(),
        phone: phone.trim() || null,
        date_of_birth: dob || null,
        gender,
        joining_date: joiningDate || null,
        company_id: companyId || null,
        department_id: deptId || null,
        designation_id: desigId || null,
        office_shift_id: shiftId || null,
        store_id: storeId || null,
        employment_type: empType,
        status: empStatus,
        base_salary_paise: Math.max(0, Math.round((Number(salaryRupees) || 0) * 100)),
        address: address.trim() || null,
        emergency_contact_name: emName.trim() || null,
        emergency_contact_phone: emPhone.trim() || null,
        bank_name: bankName.trim() || null,
        bank_account_no: bankAcc.trim() || null,
        bank_ifsc: bankIfsc.trim() || null,
        gov_id_number: govId.trim() || null,
        portal_enabled: portalEnabled,
      };

      const url = editingEmp ? `/api/v1/hrm/employees/${editingEmp.id}` : "/api/v1/hrm/employees";
      const res = await fetch(url, {
        method: editingEmp ? "PUT" : "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify(payload),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify(b?.error?.message || b?.message || "Could not save employee.", "err");
        return;
      }
      setEmpModalOpen(false);
      notify(
        editingEmp
          ? "Employee HR record updated."
          : "Employee hired! Assign Console/POS role & login access in Team → Staff.",
      );
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  async function submitResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetPwdTarget) return;
    if (resetPwdValue.length < 8) {
      notify("New password must be at least 8 characters.", "err");
      return;
    }
    if (resetPwdValue !== resetPwdConfirm) {
      notify("Passwords do not match.", "err");
      return;
    }
    setResettingPwd(true);
    try {
      const res = await fetch(`/api/v1/hrm/employees/${resetPwdTarget.id}/reset-portal-password`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify({
          password: resetPwdValue,
          new_password: resetPwdValue,
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify(b?.error?.message || b?.message || "Could not reset password.", "err");
        return;
      }
      notify(`Login password updated for ${resetPwdTarget.first_name}.`);
      setResetPwdTarget(null);
      setResetPwdValue("");
      setResetPwdConfirm("");
      await onReload();
    } finally {
      setResettingPwd(false);
    }
  }

  async function deactivateEmp(emp: HrmEmployee) {
    const confirmed = await confirmAction({
      title: "Deactivate employee?",
      message: `Deactivate employee ${emp.first_name}?`,
      confirmLabel: "Deactivate",
      tone: "danger",
    });
    if (!confirmed) return;
    const res = await fetch(`/api/v1/hrm/employees/${emp.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
    });
    if (res.ok) {
      notify("Employee deactivated.");
      await onReload();
    } else {
      const errBody = await res.json().catch(() => null);
      notify(errBody?.error?.message || errBody?.message || "Could not deactivate employee.", "err");
    }
  }

  async function deleteAttendance(row: any) {
    const confirmed = await confirmAction({
      title: "Delete attendance punch?",
      message: `Remove ${row.employee_name || "employee"}'s punch on ${row.work_date || ""}? This cannot be undone.`,
      confirmLabel: "Delete Punch",
      tone: "danger",
    });
    if (!confirmed) return;
    const res = await fetch(`/api/v1/hrm/attendance/${row.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
    });
    const body = await res.json().catch(() => null);
    if (res.ok) {
      notify("Attendance record deleted.");
      await Promise.all([loadSectionData(), onReload()]);
    } else {
      notify(body?.error?.message || body?.message || "Could not delete attendance record.", "err");
    }
  }

  async function saveAttendance(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/hrm/attendance", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify({
          employee_id: attEmpId || employees[0]?.id,
          work_date: attWorkDate,
          status: attStatus,
          punched_in_time: attIn || null,
          punched_out_time: attOut || null,
          notes: attNotes.trim() || null,
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify(b?.error?.message || "Could not save attendance entry.", "err");
        return;
      }
      setAttModalOpen(false);
      setAttNotes("");
      notify("Attendance logged.");
      await Promise.all([loadSectionData(), onReload()]);
    } finally {
      setSaving(false);
    }
  }

  function openEditAttendance(row: any) {
    setEditingAtt(row);
    setEditAttStatus(row.status || "present");
    setEditAttOut(formatIsoTimeHhMm(row.punched_out_at) || nowHhMm());
    setEditAttNotes(row.notes || "");
  }

  async function saveAttendanceEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingAtt) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/hrm/attendance/${editingAtt.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": hrmCsrf(),
        },
        body: JSON.stringify({
          status: editAttStatus,
          punched_out_time: editAttOut || null,
          notes: editAttNotes.trim() || null,
        }),
      });
      const b = await res.json().catch(() => null);
      if (!res.ok) {
        notify(b?.error?.message || "Could not update attendance punch.", "err");
        return;
      }
      setEditingAtt(null);
      notify("Attendance record updated.");
      await Promise.all([loadSectionData(), onReload()]);
    } finally {
      setSaving(false);
    }
  }

  async function reviewLeave(id: string, status: "approved" | "rejected", note = "") {
    const res = await fetch(`/api/v1/hrm/leave-requests/${id}/review`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-XSRF-TOKEN": hrmCsrf(),
      },
      body: JSON.stringify({ status, review_note: note.trim() || null }),
    });
    if (res.ok) {
      notify(`Leave request ${status}.`);
      setRejectTarget(null);
      setRejectReason("");
      await Promise.all([loadSectionData(), onReload()]);
    } else {
      const errBody = await res.json().catch(() => null);
      notify(errBody?.error?.message || errBody?.message || "Could not update leave request.", "err");
    }
  }

  function openAddLeaveType() {
    setEditingLt(null);
    setLtName("");
    setLtCode("");
    setLtDays("12");
    setLtPaid(true);
    setLtDesc("");
    setLtStatus("active");
    setLtModalOpen(true);
  }

  function openEditLeaveType(lt: any) {
    setEditingLt(lt);
    setLtName(lt.name || "");
    setLtCode(lt.code || "");
    setLtDays(String(lt.days_per_year ?? 0));
    setLtPaid(Boolean(lt.is_paid));
    setLtDesc(lt.description || "");
    setLtStatus(lt.status || "active");
    setLtModalOpen(true);
  }

  async function deleteLeaveType(lt: any) {
    const confirmed = await confirmAction({
      title: "Delete leave type?",
      message: `Delete "${lt.name}"? Leave types with existing requests cannot be deleted.`,
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    const res = await fetch(`/api/v1/hrm/leave-types/${lt.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
    });
    const body = await res.json().catch(() => null);
    if (res.ok) {
      notify("Leave type deleted.");
      await loadSectionData();
    } else {
      notify(body?.error?.message || body?.message || "Could not delete leave type.", "err");
    }
  }

  const selectClass =
    "h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none transition hover:border-accent/50 focus:border-accent cursor-pointer";

  /* -------------------------------------------------------------------------- */
  /*                               1. EMPLOYEES                                 */
  /* -------------------------------------------------------------------------- */
  const hasEmpFilters = Boolean(
    empSearch.trim() || empDeptFilter || empDesigFilter || empBranchFilter || empTypeFilter || empStatusFilter,
  );
  const filteredEmps = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter((e) => {
      if (empDeptFilter && String(e.department_id || "") !== empDeptFilter) return false;
      if (empDesigFilter && String(e.designation_id || "") !== empDesigFilter) return false;
      if (empBranchFilter && String(e.store_id || "") !== empBranchFilter) return false;
      if (empTypeFilter && String(e.employment_type || "") !== empTypeFilter) return false;
      if (empStatusFilter === "pending_role") {
        if (e.role_name && e.role_assigned !== false) return false;
      } else if (empStatusFilter && String(e.status || "active").toLowerCase() !== empStatusFilter) {
        return false;
      }
      if (q) {
        const hay = [
          e.employee_code,
          e.first_name,
          e.last_name,
          e.email,
          e.phone,
          e.role_name,
          e.department_name,
          e.designation_name,
          e.store_name,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, empSearch, empDeptFilter, empDesigFilter, empBranchFilter, empTypeFilter, empStatusFilter]);

  /* -------------------------------------------------------------------------- */
  /*                               2. ATTENDANCE                                */
  /* -------------------------------------------------------------------------- */
  const hasAttFilters = Boolean(
    attSearch.trim() || attDate || attEmpFilter || attStatusFilter || attSourceFilter,
  );
  const filteredAttRows = useMemo(() => {
    const q = attSearch.trim().toLowerCase();
    return attRows.filter((a) => {
      if (attStatusFilter && String(a.status || "present").toLowerCase() !== attStatusFilter) {
        return false;
      }
      if (attSourceFilter) {
        const src = String(a.source || "console").toLowerCase();
        const isQr = src.includes("qr");
        if (attSourceFilter === "store_qr" && !isQr) return false;
        if (attSourceFilter === "console" && isQr) return false;
      }
      if (q) {
        const hay = [a.employee_name, a.employee_code, a.employee_email, a.shift_name, a.notes]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [attRows, attSearch, attStatusFilter, attSourceFilter]);

  /* -------------------------------------------------------------------------- */
  /*                              3. LEAVE REQUESTS                             */
  /* -------------------------------------------------------------------------- */
  const hasLeaveFilters = Boolean(
    leaveSearch.trim() || leaveStatusFilter || leaveTypeFilter || leavePaidFilter,
  );
  const filteredLeaveReqs = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase();
    return leaveReqs.filter((lr) => {
      if (leaveStatusFilter && String(lr.status || "").toLowerCase() !== leaveStatusFilter) return false;
      if (leaveTypeFilter && String(lr.leave_type_id || "") !== leaveTypeFilter) return false;
      if (leavePaidFilter === "paid" && !lr.is_paid) return false;
      if (leavePaidFilter === "unpaid" && lr.is_paid) return false;
      if (q) {
        const hay = [lr.first_name, lr.last_name, lr.employee_code, lr.leave_type_name, lr.reason]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leaveReqs, leaveSearch, leaveStatusFilter, leaveTypeFilter, leavePaidFilter]);

  const filteredLeaveTypes = useMemo(() => {
    const q = leaveSearch.trim().toLowerCase();
    return leaveTypes.filter((lt) => {
      if (leavePaidFilter === "paid" && !lt.is_paid) return false;
      if (leavePaidFilter === "unpaid" && lt.is_paid) return false;
      if (q) {
        const hay = [lt.name, lt.code, lt.description].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leaveTypes, leaveSearch, leavePaidFilter]);

  /* 1. EMPLOYEES VIEW */
  if (section === "employees") {
    const pendingRoleCount = employees.filter((e) => !e.role_name || e.role_assigned === false).length;
    return (
      <div className="space-y-4">
        {sectionError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {sectionError}
          </div>
        ) : null}

        {pendingRoleCount > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs dark:border-amber-800/60 dark:bg-amber-950/35">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <Info size={15} className="shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                <strong>{pendingRoleCount}</strong> hired{" "}
                {pendingRoleCount === 1 ? "employee is" : "employees are"} awaiting Console/POS role &amp; login access assignment.
              </span>
            </div>
            <Link
              href="/staff?status=pending_role"
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-amber-700"
            >
              Assign in Team &rarr; Staff
              <ArrowRight size={12} />
            </Link>
          </div>
        ) : null}

        <FilterPanel>
          <FilterSearchRow
            value={empSearch}
            onChange={setEmpSearch}
            placeholder="Search by employee code, name, email, mobile, or role..."
            right={
              canManage ? (
                <button
                  type="button"
                  onClick={openAddEmployee}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                >
                  <Plus size={14} />
                  Add Employee
                </button>
              ) : null
            }
          />

          <FilterControlsRow
            controls={
              <>
                <select
                  aria-label="Filter by department"
                  value={empDeptFilter}
                  onChange={(e) => setEmpDeptFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by designation"
                  value={empDesigFilter}
                  onChange={(e) => setEmpDesigFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Designations</option>
                  {designations.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by branch"
                  value={empBranchFilter}
                  onChange={(e) => setEmpBranchFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Branches</option>
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by employment type"
                  value={empTypeFilter}
                  onChange={(e) => setEmpTypeFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Types</option>
                  <option value="full_time">Full Time</option>
                  <option value="part_time">Part Time</option>
                  <option value="contract">Contract</option>
                  <option value="intern">Intern</option>
                </select>
                <select
                  aria-label="Filter by status"
                  value={empStatusFilter}
                  onChange={(e) => setEmpStatusFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="pending_role">Pending Role</option>
                  <option value="on_leave">On Leave</option>
                  <option value="terminated">Terminated</option>
                </select>
              </>
            }
          />

          <FilterSummaryBar
            hasActiveFilters={hasEmpFilters}
            onReset={() => {
              setEmpSearch("");
              setEmpDeptFilter("");
              setEmpDesigFilter("");
              setEmpBranchFilter("");
              setEmpTypeFilter("");
              setEmpStatusFilter("");
            }}
            metrics={[
              {
                label: `employees showing of ${employees.length}`,
                value: filteredEmps.length,
                highlight: hasEmpFilters,
              },
            ]}
          />
        </FilterPanel>

        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Employee</th>
                  <th className="px-4 py-3">Login Access</th>
                  <th className="px-4 py-3">Dept &amp; Designation</th>
                  <th className="px-4 py-3">Shift &amp; Branch</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Base Salary</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredEmps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-muted">
                      {hasEmpFilters
                        ? "No employees match your selected filters."
                        : "No employees added yet. Onboard your first employee to sync them to Team & Permissions and Store Staff QR Check-In."}
                    </td>
                  </tr>
                ) : (
                  filteredEmps.map((emp) => {
                    const initials = `${emp.first_name?.[0] || ""}${emp.last_name?.[0] || ""}`.toUpperCase() || "ST";
                    return (
                      <tr key={emp.id} className="transition-colors hover:bg-surface-muted/40">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-accent-soft text-[11px] font-bold text-accent">
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-ink">
                                {emp.first_name} {emp.last_name || ""}
                              </div>
                              <div className="font-mono text-[11px] font-semibold text-accent">
                                {emp.employee_code}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5 text-ink">
                            <Mail size={11} className="text-muted shrink-0" />
                            <span className="truncate max-w-[190px]">{emp.email}</span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                            {emp.phone ? (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Phone size={10} /> {emp.phone}
                              </span>
                            ) : (
                              <span>No mobile</span>
                            )}
                            <span>·</span>
                            {emp.role_name && emp.role_assigned !== false ? (
                              <span className="rounded border border-line bg-bg px-1.5 py-0.2 font-semibold capitalize text-ink">
                                {emp.role_name.replace(/_/g, " ")}
                              </span>
                            ) : (
                              <Link
                                href="/staff?status=pending_role"
                                title="Assign role & login access in Team → Staff"
                                className="inline-flex items-center gap-1 transition hover:opacity-85"
                              >
                                <StatusBadge status="pending_role" className="text-[10.5px] py-0" />
                              </Link>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-muted">
                          <div className="font-medium text-ink">{emp.department_name || "Unassigned"}</div>
                          <div className="text-[11px] capitalize">
                            {emp.designation_name || emp.employment_type.replaceAll("_", " ")}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-muted">
                          <div className="text-ink">{emp.office_shift_name || "Default Shift"}</div>
                          <div className="text-[11px]">{emp.store_name || "All Branches"}</div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                              emp.status || "active",
                            )}`}
                          >
                            {String(emp.status || "active").replaceAll("_", " ")}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-ink">
                          {formatInr(emp.base_salary_paise)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {canManage ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setResetPwdTarget(emp);
                                  setResetPwdValue("");
                                  setResetPwdConfirm("");
                                  setShowResetPwd(false);
                                }}
                                title="Reset Login Password"
                                aria-label="Reset Login Password"
                                className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-sky-600 hover:bg-sky-50 dark:text-sky-400 dark:hover:bg-sky-950/40 cursor-pointer"
                              >
                                <KeyRound size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditEmployee(emp)}
                                title="Edit Employee"
                                aria-label="Edit Employee"
                                className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-accent hover:bg-accent-soft cursor-pointer"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => void deactivateEmp(emp)}
                                title="Deactivate Employee"
                                aria-label="Deactivate Employee"
                                className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted">View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Onboard / Edit Employee Modal */}
        {empModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={saveEmployee}
              className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    {editingEmp
                      ? `Edit Employee · ${editingEmp.employee_code}`
                      : "Hire New Employee"}
                  </h3>
                  <p className="text-[11.5px] text-muted">
                    Record HR profile, shift, salary, and Store Staff QR check-in access.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  aria-label="Close modal"
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200">
                <Info size={15} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <span>
                  Role, branch scope, and Console/POS login access are assigned in{" "}
                  <Link href="/staff?status=pending_role" className="font-semibold underline hover:opacity-80">
                    Team &rarr; Staff
                  </Link>{" "}
                  after hiring.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-ink">
                  First Name *
                  <input
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Last Name
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Employee Code
                  <input
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                    placeholder="Auto (EMP-0001)"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold text-ink">
                  Work Email *
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="staff@yourstore.com"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Mobile Number <span className="font-normal text-muted">(Mobile + OTP)</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="9876543210"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <label className="text-xs font-semibold text-ink">
                  Company
                  <select
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="">Default</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Department
                  <select
                    value={deptId}
                    onChange={(e) => setDeptId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Designation
                  <select
                    value={desigId}
                    onChange={(e) => setDesigId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {designations.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Office Shift
                  <select
                    value={shiftId}
                    onChange={(e) => setShiftId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="">Default Shift</option>
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.start_time}-{s.end_time})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-ink">
                  Home Branch / Warehouse
                  <select
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="">All Locations</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Employment Type
                  <select
                    value={empType}
                    onChange={(e) => setEmpType(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="full_time">Full Time</option>
                    <option value="part_time">Part Time</option>
                    <option value="contract">Contract</option>
                    <option value="intern">Intern</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Monthly Base Salary (₹)
                  <input
                    type="number"
                    min="0"
                    value={salaryRupees}
                    onChange={(e) => setSalaryRupees(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="text-xs font-semibold text-ink">
                  Joining Date
                  <div className="mt-1">
                    <DatePicker value={joiningDate} onChange={setJoiningDate} placeholder="Joining Date" />
                  </div>
                </div>
                <div className="text-xs font-semibold text-ink">
                  Date of Birth <span className="font-normal text-muted">(HR record)</span>
                  <div className="mt-1">
                    <DatePicker value={dob} onChange={setDob} placeholder="Optional DOB" />
                  </div>
                </div>
                <label className="text-xs font-semibold text-ink">
                  Gender
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="text-xs font-semibold text-ink">
                  Gov ID / PAN / Aadhaar
                  <input
                    value={govId}
                    onChange={(e) => setGovId(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              {editingEmp ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="text-xs font-semibold text-ink">
                    Employment Status
                    <select
                      value={empStatus}
                      onChange={(e) => setEmpStatus(e.target.value)}
                      className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-normal text-ink cursor-pointer"
                    >
                      <option value="active">Active</option>
                      <option value="on_leave">On Leave</option>
                      <option value="terminated">Terminated</option>
                    </select>
                  </label>
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-ink">
                  Bank Name
                  <input
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Bank Account #
                  <input
                    value={bankAcc}
                    onChange={(e) => setBankAcc(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Bank IFSC
                  <input
                    value={bankIfsc}
                    onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-semibold text-ink">
                  Address
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Emergency Contact
                  <input
                    value={emName}
                    onChange={(e) => setEmName(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="text-xs font-semibold text-ink">
                  Emergency Phone
                  <input
                    value={emPhone}
                    onChange={(e) => setEmPhone(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={portalEnabled}
                  onChange={(e) => setPortalEnabled(e.target.checked)}
                  className="size-4 accent-accent cursor-pointer"
                />
                <span>Enable Store Staff QR Check-In &amp; Self-Service Access</span>
              </label>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setEmpModalOpen(false)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Saving..." : editingEmp ? "Save Employee" : "Hire Employee"}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {/* Reset Password Modal (Explicit Password, min 8 chars — NEVER DOB) */}
        {resetPwdTarget ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={submitResetPassword}
              className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Reset Staff Login Password</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {resetPwdTarget.first_name} {resetPwdTarget.last_name || ""} ({resetPwdTarget.email})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setResetPwdTarget(null)}
                  aria-label="Close modal"
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    New Password (min 8 characters) *
                  </label>
                  <div className="relative">
                    <input
                      type={showResetPwd ? "text" : "password"}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetPwdValue}
                      onChange={(e) => setResetPwdValue(e.target.value)}
                      placeholder="Enter new password"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface pl-3 pr-9 text-xs text-ink outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPwd((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                    >
                      {showResetPwd ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Confirm New Password *
                  </label>
                  <input
                    type={showResetPwd ? "text" : "password"}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={resetPwdConfirm}
                    onChange={(e) => setResetPwdConfirm(e.target.value)}
                    placeholder="Re-enter new password"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setResetPwdTarget(null)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resettingPwd}
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {resettingPwd ? "Updating..." : "Update Password"}
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    );
  }

  /* 2. ATTENDANCE VIEW */
  if (section === "attendance") {
    const isTodaySelected = attDate === todayIso();
    return (
      <div className="space-y-4">
        {sectionError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {sectionError}
          </div>
        ) : null}

        {/* Attendance & Clock-Out Policy Settings Panel */}
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <button
            type="button"
            onClick={() => setPolicyOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-surface-muted/40"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                <SlidersHorizontal size={16} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-ink">Attendance &amp; Shift Clock-Out Policy</span>
                  {policy ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        policy.enforce_shift_clockout_lock
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "border-line bg-bg text-muted"
                      }`}
                    >
                      <Lock size={9} />
                      {policy.enforce_shift_clockout_lock ? "Shift Lock ON" : "Shift Lock OFF"}
                    </span>
                  ) : null}
                  {policy?.geofence_enabled ? (
                    <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                      Geofence {policy.geofence_radius_meters}m
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  Configure shift clock-out lock, double-scan cooldown, geofence radius, and auto-checkout safety window.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-accent shrink-0">
              {policyOpen ? "Hide" : "Configure"}
              {policyOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </span>
          </button>

          {policyOpen ? (
            <form onSubmit={saveAttendancePolicy} className="space-y-4 border-t border-line bg-bg/30 p-5">
              {stores.length > 1 ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">Policy Branch</span>
                  <select
                    aria-label="Attendance policy store"
                    value={policyStoreId}
                    onChange={(e) => {
                      setPolicyStoreId(e.target.value);
                      void loadAttendancePolicy(e.target.value);
                    }}
                    className={selectClass}
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {policyLoading || !policy ? (
                <p className="py-4 text-center text-xs text-muted">Loading attendance policy...</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface p-3.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canManage}
                        checked={policy.enforce_shift_clockout_lock}
                        onChange={(e) =>
                          setPolicy((p) => (p ? { ...p, enforce_shift_clockout_lock: e.target.checked } : p))
                        }
                        className="mt-0.5 size-4 accent-accent cursor-pointer disabled:opacity-50"
                      />
                      <span>
                        <span className="font-semibold text-ink">Enforce Shift Clock-Out Lock</span>
                        <span className="mt-0.5 block text-[11px] text-muted">
                          Staff scanning Store QR cannot clock out early until their shift ends (or a Manager PIN overrides).
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface p-3.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canManage}
                        checked={policy.geofence_enabled}
                        onChange={(e) => setPolicy((p) => (p ? { ...p, geofence_enabled: e.target.checked } : p))}
                        className="mt-0.5 size-4 accent-accent cursor-pointer disabled:opacity-50"
                      />
                      <span>
                        <span className="font-semibold text-ink">Enable Branch Geofence Check</span>
                        <span className="mt-0.5 block text-[11px] text-muted">
                          Require staff to be within the configured GPS radius of the store branch during QR check-in/out.
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <label className="block text-xs font-semibold text-ink">
                      Default Min Shift (min)
                      <input
                        type="number"
                        min="0"
                        max="1440"
                        disabled={!canManage}
                        value={policy.default_min_shift_minutes}
                        onChange={(e) =>
                          setPolicy((p) =>
                            p ? { ...p, default_min_shift_minutes: Number(e.target.value) || 0 } : p,
                          )
                        }
                        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-60"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-ink">
                      Early Clock-Out Grace (min)
                      <input
                        type="number"
                        min="0"
                        max="180"
                        disabled={!canManage}
                        value={policy.early_clockout_grace_minutes}
                        onChange={(e) =>
                          setPolicy((p) =>
                            p ? { ...p, early_clockout_grace_minutes: Number(e.target.value) || 0 } : p,
                          )
                        }
                        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-60"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-ink">
                      Double-Scan Cooldown (sec)
                      <input
                        type="number"
                        min="0"
                        max="3600"
                        disabled={!canManage}
                        value={policy.double_scan_cooldown_seconds}
                        onChange={(e) =>
                          setPolicy((p) =>
                            p ? { ...p, double_scan_cooldown_seconds: Number(e.target.value) || 0 } : p,
                          )
                        }
                        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-60"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-ink">
                      Geofence Radius (meters)
                      <input
                        type="number"
                        min="25"
                        max="5000"
                        disabled={!canManage || !policy.geofence_enabled}
                        value={policy.geofence_radius_meters}
                        onChange={(e) =>
                          setPolicy((p) =>
                            p ? { ...p, geofence_radius_meters: Number(e.target.value) || 200 } : p,
                          )
                        }
                        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-50"
                      />
                    </label>

                    <label className="block text-xs font-semibold text-ink">
                      Auto Clock-Out After Shift (hrs)
                      <input
                        type="number"
                        min="1"
                        max="24"
                        disabled={!canManage}
                        value={policy.auto_checkout_after_shift_hours}
                        onChange={(e) =>
                          setPolicy((p) =>
                            p ? { ...p, auto_checkout_after_shift_hours: Number(e.target.value) || 4 } : p,
                          )
                        }
                        className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent disabled:opacity-60"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                    <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                      <ShieldCheck
                        size={14}
                        className={policy.has_supervisor_pin ? "text-emerald-600" : "text-amber-600"}
                      />
                      <span>
                        {policy.has_supervisor_pin
                          ? "Manager override PIN is configured for emergency early clock-outs."
                          : "No Manager PIN configured yet — set a 4-digit PIN in Team → Staff for emergency early clock-out overrides."}
                      </span>
                    </div>
                    {canManage ? (
                      <button
                        type="submit"
                        disabled={policySaving}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50"
                      >
                        <Save size={13} />
                        {policySaving ? "Saving Policy..." : "Save Policy"}
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </form>
          ) : null}
        </section>

        <FilterPanel>
          <FilterSearchRow
            value={attSearch}
            onChange={setAttSearch}
            placeholder="Search employee name, code, shift, or remarks..."
            right={
              <>
                <Link
                  href="/hrm/staff-qr"
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300 cursor-pointer"
                >
                  <QrCode size={14} />
                  Store Staff QR
                </Link>
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAttEmpId(employees[0]?.id || "");
                      setAttWorkDate(todayIso());
                      setAttModalOpen(true);
                    }}
                    className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                  >
                    <Plus size={14} />
                    Mark Attendance
                  </button>
                ) : null}
              </>
            }
          />

          <FilterControlsRow
            controls={
              <>
                <div className="w-[175px]">
                  <DatePicker value={attDate} onChange={setAttDate} placeholder="All dates" />
                </div>
                <button
                  type="button"
                  onClick={() => setAttDate(isTodaySelected ? "" : todayIso())}
                  className={`h-9 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                    isTodaySelected
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-line bg-surface text-muted hover:text-ink"
                  }`}
                >
                  Today
                </button>
                <select
                  aria-label="Filter by employee"
                  value={attEmpFilter}
                  onChange={(e) => setAttEmpFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Employees</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.first_name} {e.last_name || ""} ({e.employee_code})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by status"
                  value={attStatusFilter}
                  onChange={(e) => setAttStatusFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Statuses</option>
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="half_day">Half Day</option>
                  <option value="absent">Absent</option>
                  <option value="on_leave">On Leave</option>
                </select>
                <select
                  aria-label="Filter by source"
                  value={attSourceFilter}
                  onChange={(e) => setAttSourceFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Sources</option>
                  <option value="store_qr">Store QR</option>
                  <option value="console">Manual Console</option>
                </select>
              </>
            }
          />

          <FilterSummaryBar
            hasActiveFilters={hasAttFilters}
            onReset={() => {
              setAttSearch("");
              setAttDate("");
              setAttEmpFilter("");
              setAttStatusFilter("");
              setAttSourceFilter("");
            }}
            metrics={[
              {
                label: `punches showing of ${attRows.length}`,
                value: filteredAttRows.length,
                highlight: hasAttFilters,
              },
            ]}
          />
        </FilterPanel>

        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Employee</th>
                  <th className="px-4 py-3">Work Date</th>
                  <th className="px-4 py-3">Shift</th>
                  <th className="px-4 py-3">Clock In (IST)</th>
                  <th className="px-4 py-3">Clock Out (IST)</th>
                  <th className="px-4 py-3">Worked / OT</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredAttRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-12 text-center text-muted">
                      No attendance punches recorded for the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredAttRows.map((a) => {
                    const isQr = String(a.source || "").toLowerCase().includes("qr");
                    const workedLabel = formatMinutesCompact(a.worked_minutes);
                    const overtimeMins = Number(a.overtime_minutes ?? 0);
                    return (
                      <tr key={a.id} className="transition-colors hover:bg-surface-muted/40">
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-ink">
                            {a.employee_name}{" "}
                            {a.employee_code ? (
                              <span className="font-mono text-[11px] font-normal text-muted">
                                ({a.employee_code})
                              </span>
                            ) : null}
                          </div>
                          {a.notes ? <div className="text-[11px] text-muted">{a.notes}</div> : null}
                          {a.early_checkout_reason ? (
                            <div className="mt-1 inline-flex flex-wrap items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                              Early override: {a.early_checkout_reason}
                              {a.early_checkout_approved_by_name ? ` (by ${a.early_checkout_approved_by_name})` : ""}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-muted whitespace-nowrap">
                          {a.work_date || String(a.punched_in_at || "").slice(0, 10)}
                        </td>
                        <td className="px-4 py-3.5 text-muted">{a.shift_name || "Standard"}</td>
                        <td className="px-4 py-3.5 font-mono text-ink whitespace-nowrap">
                          {a.punched_in_at ? formatTimeIST(a.punched_in_at) : "—"}
                        </td>
                        <td className="px-4 py-3.5 font-mono whitespace-nowrap">
                          {a.punched_out_at ? (
                            <div className="flex flex-col gap-1">
                              <span className="text-ink">{formatTimeIST(a.punched_out_at)}</span>
                              {a.auto_checked_out ? (
                                <span className="inline-flex w-fit rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-sky-700 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300">
                                  Auto Clock-Out
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-sans text-[11px] font-semibold text-emerald-600">
                              <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Active
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {workedLabel ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-semibold text-ink">{workedLabel}</span>
                              {overtimeMins > 0 ? (
                                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-800 dark:border-violet-800/70 dark:bg-violet-950/50 dark:text-violet-200">
                                  +{formatMinutesCompact(overtimeMins)} OT
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                              isQr
                                ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300"
                                : "border-line bg-bg text-muted"
                            }`}
                          >
                            {isQr ? <QrCode size={10} /> : null}
                            {isQr ? "Store QR" : "Manual"}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusBadge status={a.status || "present"} />
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {canManage ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditAttendance(a)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                              >
                                {!a.punched_out_at ? <Clock size={12} className="text-accent" /> : <Edit2 size={12} className="text-accent" />}
                                {!a.punched_out_at ? "Clock Out / Edit" : "Edit"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteAttendance(a)}
                                title="Delete Attendance Punch"
                                aria-label="Delete Attendance Punch"
                                className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted">View only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Manual Attendance Modal */}
        {attModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={saveAttendance}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-sm font-semibold text-ink">Manual Attendance Entry</h3>
                <button
                  type="button"
                  onClick={() => setAttModalOpen(false)}
                  aria-label="Close modal"
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <select
                required
                value={attEmpId}
                onChange={(e) => setAttEmpId(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="">Select Employee</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.first_name} {e.last_name || ""} ({e.employee_code})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <DatePicker value={attWorkDate} onChange={setAttWorkDate} placeholder="Work date" />
                <select
                  value={attStatus}
                  onChange={(e) => setAttStatus(e.target.value)}
                  className="h-9 rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
                >
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="half_day">Half Day</option>
                  <option value="absent">Absent</option>
                  <option value="on_leave">On Leave</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 text-xs font-semibold text-ink">Clock In Time</div>
                  <TimePicker value={attIn} onChange={setAttIn} placeholder="In time" triggerClassName="h-9.5" />
                </div>
                <div>
                  <div className="mb-1 text-xs font-semibold text-ink">Clock Out Time</div>
                  <TimePicker value={attOut} onChange={setAttOut} placeholder="Out time" triggerClassName="h-9.5" />
                </div>
              </div>
              <input
                value={attNotes}
                onChange={(e) => setAttNotes(e.target.value)}
                placeholder="Remarks"
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setAttModalOpen(false)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Saving..." : "Save Entry"}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {/* Clock Out / Edit Attendance Modal */}
        {editingAtt ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={saveAttendanceEdit}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    {!editingAtt.punched_out_at ? "Clock Out / Edit Punch" : "Edit Attendance Record"}
                  </h3>
                  <p className="text-xs text-muted">
                    {editingAtt.employee_name} · {editingAtt.work_date || String(editingAtt.punched_in_at || "").slice(0, 10)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingAtt(null)}
                  aria-label="Close modal"
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Status</label>
                  <select
                    value={editAttStatus}
                    onChange={(e) => setEditAttStatus(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
                  >
                    <option value="present">Present</option>
                    <option value="late">Late</option>
                    <option value="half_day">Half Day</option>
                    <option value="absent">Absent</option>
                    <option value="on_leave">On Leave</option>
                  </select>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">Clock Out Time</span>
                    <button
                      type="button"
                      onClick={() => setEditAttOut(nowHhMm())}
                      className="text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                    >
                      Set Now
                    </button>
                  </div>
                  <TimePicker
                    value={editAttOut}
                    onChange={setEditAttOut}
                    placeholder="Select clock-out time"
                    triggerClassName="h-9.5"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Remarks</label>
                  <input
                    value={editAttNotes}
                    onChange={(e) => setEditAttNotes(e.target.value)}
                    placeholder="Optional adjustment note"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setEditingAtt(null)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? "Saving..." : "Update Attendance"}
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    );
  }

  /* 3. LEAVE REQUESTS & LEAVE TYPES VIEW */
  return (
    <div className="space-y-4">
      {sectionError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {sectionError}
        </div>
      ) : null}
      <FilterPanel>
        <FilterSegmentedTabs
          value={leaveSubTab}
          onChange={(id) => setLeaveSubTab(id as "requests" | "types")}
          tabs={[
            { id: "requests", label: "Requests", count: leaveReqs.length },
            { id: "types", label: "Leave Types", count: leaveTypes.length },
          ]}
          right={
            canManage ? (
              leaveSubTab === "requests" ? (
                <button
                  type="button"
                  onClick={() => {
                    setLrEmpId(employees[0]?.id || "");
                    setLrModalOpen(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Plus size={14} /> Log Leave Request
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openAddLeaveType}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Plus size={14} /> Add Leave Type
                </button>
              )
            ) : null
          }
        />

        <FilterSearchRow
          value={leaveSearch}
          onChange={setLeaveSearch}
          placeholder={
            leaveSubTab === "requests"
              ? "Search employee name, code, leave type, or reason..."
              : "Search leave type name or code..."
          }
        />

        <FilterControlsRow
          controls={
            <>
              {leaveSubTab === "requests" ? (
                <>
                  <select
                    aria-label="Filter by status"
                    value={leaveStatusFilter}
                    onChange={(e) => setLeaveStatusFilter(e.target.value)}
                    className={selectClass}
                  >
                    <option value="">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <select
                    aria-label="Filter by leave type"
                    value={leaveTypeFilter}
                    onChange={(e) => setLeaveTypeFilter(e.target.value)}
                    className={selectClass}
                  >
                    <option value="">All Leave Types</option>
                    {leaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <select
                aria-label="Filter by paid or unpaid"
                value={leavePaidFilter}
                onChange={(e) => setLeavePaidFilter(e.target.value)}
                className={selectClass}
              >
                <option value="">Paid &amp; Unpaid</option>
                <option value="paid">Paid Leave</option>
                <option value="unpaid">Unpaid (Loss of Pay)</option>
              </select>
            </>
          }
        />

        <FilterSummaryBar
          hasActiveFilters={hasLeaveFilters}
          onReset={() => {
            setLeaveSearch("");
            setLeaveStatusFilter("");
            setLeaveTypeFilter("");
            setLeavePaidFilter("");
          }}
          metrics={[
            {
              label:
                leaveSubTab === "requests"
                  ? `requests showing of ${leaveReqs.length}`
                  : `leave types showing of ${leaveTypes.length}`,
              value: leaveSubTab === "requests" ? filteredLeaveReqs.length : filteredLeaveTypes.length,
              highlight: hasLeaveFilters,
            },
          ]}
        />
      </FilterPanel>

      {leaveSubTab === "requests" ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Employee</th>
                  <th className="px-4 py-3">Leave Type</th>
                  <th className="px-4 py-3">Dates &amp; Days</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredLeaveReqs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-muted">
                      {hasLeaveFilters
                        ? "No leave requests match your current filters."
                        : "No leave requests submitted yet. Staff can apply directly by scanning their branch's Store Staff QR."}
                    </td>
                  </tr>
                ) : (
                  filteredLeaveReqs.map((lr) => (
                    <tr key={lr.id} className="transition-colors hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-semibold text-ink">
                        {lr.first_name} {lr.last_name || ""}{" "}
                        <span className="font-mono text-[11px] font-normal text-muted">({lr.employee_code})</span>
                      </td>
                      <td className="px-4 py-3.5 text-ink">
                        <span className="font-medium">{lr.leave_type_name}</span>{" "}
                        {lr.is_paid ? (
                          <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                            Paid
                          </span>
                        ) : (
                          <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.2 text-[10px] font-semibold text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                            Unpaid
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-muted whitespace-nowrap">
                        {lr.start_date} → {lr.end_date} ({lr.total_days}d)
                      </td>
                      <td className="px-4 py-3.5 text-muted max-w-[240px]">
                        <div className="truncate" title={lr.reason || ""}>
                          {lr.reason || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                            lr.status,
                          )}`}
                        >
                          {lr.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {lr.status === "pending" && canManage ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void reviewLeave(lr.id, "approved")}
                              className="inline-flex h-7.5 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <CheckCircle2 size={12} /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectTarget(lr);
                                setRejectReason("");
                              }}
                              className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                            >
                              <XCircle size={12} /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted">
                            {lr.status === "pending"
                              ? "Pending review"
                              : lr.reviewed_by_name
                                ? `By ${lr.reviewed_by_name}`
                                : "Reviewed"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filteredLeaveTypes.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-line bg-surface p-10 text-center text-xs text-muted">
              No leave types match your filter.
            </div>
          ) : (
            filteredLeaveTypes.map((lt) => (
              <div key={lt.id} className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink text-sm">{lt.name}</span>
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-[10.5px] font-bold text-accent">
                      {lt.code || "LT"}
                    </span>
                  </div>
                  <div className="text-xl font-bold tabular-nums text-ink">{lt.days_per_year} days / yr</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    <span>{lt.is_paid ? "Paid Leave Allowance" : "Unpaid (Loss of Pay)"}</span>
                    {lt.status && lt.status !== "active" ? <StatusBadge status={lt.status} /> : null}
                  </div>
                  {lt.description ? <p className="text-[11px] text-muted line-clamp-2">{lt.description}</p> : null}
                </div>
                {canManage ? (
                  <div className="flex items-center justify-end gap-1.5 border-t border-line/70 pt-2.5">
                    <button
                      type="button"
                      onClick={() => openEditLeaveType(lt)}
                      title="Edit Leave Type"
                      aria-label="Edit Leave Type"
                      className="inline-flex h-7.5 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-accent hover:bg-accent-soft cursor-pointer"
                    >
                      <Edit2 size={11} /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteLeaveType(lt)}
                      title="Delete Leave Type"
                      aria-label="Delete Leave Type"
                      className="grid size-7.5 place-items-center rounded-lg border border-line bg-surface text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}

      {/* Reject Leave Modal */}
      {rejectTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void reviewLeave(rejectTarget.id, "rejected", rejectReason);
            }}
            className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">Reject Leave Request</h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <p className="text-xs text-muted">
              Rejecting <strong className="text-ink">{rejectTarget.first_name}&apos;s</strong>{" "}
              {rejectTarget.leave_type_name} ({rejectTarget.start_date} → {rejectTarget.end_date}).
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Optional rejection note shown to the employee..."
              className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-ink outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Confirm Reject
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Add / Edit Leave Type Modal */}
      {ltModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const url = editingLt ? `/api/v1/hrm/leave-types/${editingLt.id}` : "/api/v1/hrm/leave-types";
              const res = await fetch(url, {
                method: editingLt ? "PUT" : "POST",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  "Content-Type": "application/json",
                  "X-XSRF-TOKEN": hrmCsrf(),
                },
                body: JSON.stringify({
                  name: ltName.trim(),
                  code: ltCode.trim() || null,
                  days_per_year: Number(ltDays) || 0,
                  is_paid: ltPaid,
                  description: ltDesc.trim() || null,
                  ...(editingLt ? { status: ltStatus } : {}),
                }),
              });
              const b = await res.json().catch(() => null);
              if (res.ok) {
                setLtModalOpen(false);
                setEditingLt(null);
                setLtName("");
                setLtCode("");
                setLtDesc("");
                notify(editingLt ? "Leave type updated." : "Leave type added.");
                await loadSectionData();
              } else {
                notify(b?.error?.message || b?.message || "Could not save leave type.", "err");
              }
            }}
            className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">
                {editingLt ? "Edit Leave Type" : "Create Leave Type"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setLtModalOpen(false);
                  setEditingLt(null);
                }}
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <input
              required
              value={ltName}
              onChange={(e) => setLtName(e.target.value)}
              placeholder="Name * (e.g. Paternity Leave)"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                value={ltCode}
                onChange={(e) => setLtCode(e.target.value.toUpperCase())}
                placeholder="Code (PL)"
                className="h-9.5 rounded-xl border border-line bg-surface px-3 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
              />
              <input
                required
                type="number"
                min="0"
                max="365"
                value={ltDays}
                onChange={(e) => setLtDays(e.target.value)}
                placeholder="Days/Yr"
                className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <input
              value={ltDesc}
              onChange={(e) => setLtDesc(e.target.value)}
              placeholder="Short description (optional)"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
            {editingLt ? (
              <select
                value={ltStatus}
                onChange={(e) => setLtStatus(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            ) : null}
            <label className="flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={ltPaid}
                onChange={(e) => setLtPaid(e.target.checked)}
                className="size-4 accent-accent cursor-pointer"
              />
              Paid Leave Type
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setLtModalOpen(false);
                  setEditingLt(null);
                }}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
              >
                {editingLt ? "Update" : "Save"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Log Leave Request Modal */}
      {lrModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await fetch("/api/v1/hrm/leave-requests", {
                method: "POST",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  "Content-Type": "application/json",
                  "X-XSRF-TOKEN": hrmCsrf(),
                },
                body: JSON.stringify({
                  employee_id: lrEmpId,
                  leave_type_id: lrTypeId,
                  start_date: lrStart,
                  end_date: lrHalf ? lrStart : lrEnd,
                  is_half_day: lrHalf,
                  reason: lrReason.trim() || null,
                }),
              });
              if (res.ok) {
                setLrModalOpen(false);
                setLrReason("");
                notify("Leave request logged.");
                await Promise.all([loadSectionData(), onReload()]);
              } else {
                const errBody = await res.json().catch(() => null);
                notify(errBody?.error?.message || errBody?.message || "Could not log leave request.", "err");
              }
            }}
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">Log Employee Leave Request</h3>
              <button
                type="button"
                onClick={() => setLrModalOpen(false)}
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <select
              required
              value={lrEmpId}
              onChange={(e) => setLrEmpId(e.target.value)}
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
            >
              <option value="">Select Employee</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.first_name} {e.last_name || ""}
                </option>
              ))}
            </select>
            <select
              required
              value={lrTypeId}
              onChange={(e) => setLrTypeId(e.target.value)}
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
            >
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.name}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <DatePicker value={lrStart} onChange={setLrStart} placeholder="Leave start" />
              <DatePicker value={lrHalf ? lrStart : lrEnd} onChange={setLrEnd} placeholder="Leave end" />
            </div>
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={lrHalf}
                onChange={(e) => setLrHalf(e.target.checked)}
                className="size-4 accent-accent cursor-pointer"
              />
              Half-Day Leave
            </label>
            <input
              value={lrReason}
              onChange={(e) => setLrReason(e.target.value)}
              placeholder="Reason"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setLrModalOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
              >
                Submit
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

"use client";

import {
  confirmAction,
  FilterControlsRow,
  FilterPanel,
  FilterSearchRow,
  FilterSummaryBar,
  TimePicker,
} from "@selfx/ui";
import { Edit2, Lock, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  hrmCsrf,
  hrmStatusPillClass,
  type HrmCompany,
  type HrmDepartment,
  type HrmDesignation,
  type HrmShift,
} from "./HrmWorkspace";

const WEEK_DAYS = [
  { key: "mon", short: "M", label: "Mon" },
  { key: "tue", short: "T", label: "Tue" },
  { key: "wed", short: "W", label: "Wed" },
  { key: "thu", short: "T", label: "Thu" },
  { key: "fri", short: "F", label: "Fri" },
  { key: "sat", short: "S", label: "Sat" },
  { key: "sun", short: "S", label: "Sun" },
] as const;

export function HrmOrgPanels({
  section,
  companies,
  departments,
  designations,
  shifts,
  canManage = true,
  onReload,
  notify,
}: {
  section: "company" | "departments" | "designations" | "office-shift";
  companies: HrmCompany[];
  departments: HrmDepartment[];
  designations: HrmDesignation[];
  shifts: HrmShift[];
  canManage?: boolean;
  onReload: () => Promise<void>;
  notify: (text: string, kind?: "ok" | "err") => void;
}) {
  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");

  useEffect(() => {
    setSearch("");
    setStatusFilter("");
    setCompanyFilter("");
    setDepartmentFilter("");
  }, [section]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);

  // Company form
  const [cName, setCName] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cCountry, setCCountry] = useState("India");
  const [cCity, setCCity] = useState("");
  const [cAddress, setCAddress] = useState("");
  const [cRegNo, setCRegNo] = useState("");
  const [cStatus, setCStatus] = useState("active");

  // Department & Designation form
  const [dName, setDName] = useState("");
  const [dCode, setDCode] = useState("");
  const [dCompanyId, setDCompanyId] = useState("");
  const [dDepartmentId, setDDepartmentId] = useState("");
  const [dDesc, setDDesc] = useState("");
  const [dStatus, setDStatus] = useState("active");

  // Shift form
  const [sName, setSName] = useState("");
  const [sCompanyId, setSCompanyId] = useState("");
  const [sStart, setSStart] = useState("09:00");
  const [sEnd, setSEnd] = useState("18:00");
  const [sGrace, setSGrace] = useState("15");
  const [sLockClockout, setSLockClockout] = useState(true);
  const [sEarlyGrace, setSEarlyGrace] = useState("15");
  const [sMinShift, setSMinShift] = useState("");
  const [sDays, setSDays] = useState<string[]>(["mon", "tue", "wed", "thu", "fri", "sat"]);
  const [sStatus, setSStatus] = useState("active");

  function openAdd() {
    setEditing(null);
    setCName("");
    setCPhone("");
    setCEmail("");
    setCCountry("India");
    setCCity("");
    setCAddress("");
    setCRegNo("");
    setCStatus("active");
    setDName("");
    setDCode("");
    setDCompanyId(companies[0]?.id || "");
    setDDepartmentId(departments[0]?.id || "");
    setDDesc("");
    setDStatus("active");
    setSName("");
    setSCompanyId(companies[0]?.id || "");
    setSStart("09:00");
    setSEnd("18:00");
    setSGrace("15");
    setSLockClockout(true);
    setSEarlyGrace("15");
    setSMinShift("");
    setSDays(["mon", "tue", "wed", "thu", "fri", "sat"]);
    setSStatus("active");
    setModalOpen(true);
  }

  function openEdit(row: any) {
    setEditing(row);
    if (section === "company") {
      setCName(row.name || "");
      setCPhone(row.phone || "");
      setCEmail(row.email || "");
      setCCountry(row.country || "");
      setCCity(row.city || "");
      setCAddress(row.address || "");
      setCRegNo(row.registration_no || "");
      setCStatus(row.status || "active");
    } else if (section === "departments") {
      setDName(row.name || "");
      setDCode(row.code || "");
      setDCompanyId(row.company_id || "");
      setDDesc(row.description || "");
      setDStatus(row.status || "active");
    } else if (section === "designations") {
      setDName(row.name || "");
      setDCompanyId(row.company_id || "");
      setDDepartmentId(row.department_id || "");
      setDDesc(row.description || "");
      setDStatus(row.status || "active");
    } else {
      setSName(row.name || "");
      setSCompanyId(row.company_id || "");
      setSStart(row.start_time || "09:00");
      setSEnd(row.end_time || "18:00");
      setSGrace(String(row.grace_minutes ?? 15));
      setSLockClockout(row.lock_clockout_until_shift_end !== false);
      setSEarlyGrace(String(row.early_clockout_grace_minutes ?? 15));
      setSMinShift(row.min_shift_minutes != null ? String(row.min_shift_minutes) : "");
      setSDays(Array.isArray(row.weekly_schedule) ? row.weekly_schedule : ["mon", "tue", "wed", "thu", "fri", "sat"]);
      setSStatus(row.status || "active");
    }
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      let url = "";
      let payload: Record<string, unknown> = {};
      if (section === "company") {
        url = editing ? `/api/v1/hrm/companies/${editing.id}` : "/api/v1/hrm/companies";
        payload = {
          name: cName.trim(),
          phone: cPhone.trim() || null,
          email: cEmail.trim() || null,
          country: cCountry.trim() || null,
          city: cCity.trim() || null,
          address: cAddress.trim() || null,
          registration_no: cRegNo.trim() || null,
          status: cStatus,
        };
      } else if (section === "departments") {
        url = editing ? `/api/v1/hrm/departments/${editing.id}` : "/api/v1/hrm/departments";
        payload = {
          name: dName.trim(),
          code: dCode.trim() || null,
          company_id: dCompanyId || null,
          description: dDesc.trim() || null,
          status: dStatus,
        };
      } else if (section === "designations") {
        url = editing ? `/api/v1/hrm/designations/${editing.id}` : "/api/v1/hrm/designations";
        payload = {
          name: dName.trim(),
          company_id: dCompanyId || null,
          department_id: dDepartmentId || null,
          description: dDesc.trim() || null,
          status: dStatus,
        };
      } else {
        url = editing ? `/api/v1/hrm/shifts/${editing.id}` : "/api/v1/hrm/shifts";
        const parsedMin = sMinShift.trim() === "" ? null : Math.max(30, Math.min(1440, Number(sMinShift) || 0));
        payload = {
          name: sName.trim(),
          company_id: sCompanyId || null,
          start_time: sStart,
          end_time: sEnd,
          grace_minutes: Number(sGrace) || 0,
          lock_clockout_until_shift_end: sLockClockout,
          early_clockout_grace_minutes: Math.max(0, Math.min(180, Number(sEarlyGrace) || 0)),
          min_shift_minutes: parsedMin,
          weekly_schedule: sDays,
          status: sStatus,
        };
      }

      const res = await fetch(url, {
        method: editing ? "PUT" : "POST",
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
        notify(b?.error?.message ?? "Could not save record.", "err");
        return;
      }
      setModalOpen(false);
      notify(editing ? "Record updated." : "Record created.");
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const confirmed = await confirmAction({
      title: "Delete record?",
      message: "Delete this record?",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    const base =
      section === "company"
        ? "companies"
        : section === "departments"
          ? "departments"
          : section === "designations"
            ? "designations"
            : "shifts";
    const res = await fetch(`/api/v1/hrm/${base}/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
    });
    if (res.ok) {
      notify("Record deleted.");
      await onReload();
    } else {
      const errBody = await res.json().catch(() => null);
      notify(errBody?.error?.message || errBody?.message || "Could not delete record.", "err");
    }
  }

  const totalCount =
    section === "company"
      ? companies.length
      : section === "departments"
        ? departments.length
        : section === "designations"
          ? designations.length
          : shifts.length;

  const hasActiveFilters = Boolean(search.trim() || statusFilter || companyFilter || departmentFilter);

  function clearFilters() {
    setSearch("");
    setStatusFilter("");
    setCompanyFilter("");
    setDepartmentFilter("");
  }

  const filteredRows = useMemo(() => {
    const source: any[] =
      section === "company"
        ? companies
        : section === "departments"
          ? departments
          : section === "designations"
            ? designations
            : shifts;

    const q = search.trim().toLowerCase();
    return source.filter((r) => {
      if (statusFilter && String(r.status || "active").toLowerCase() !== statusFilter) {
        return false;
      }
      if (companyFilter && section !== "company" && String(r.company_id || "") !== companyFilter) {
        return false;
      }
      if (departmentFilter && section === "designations" && String(r.department_id || "") !== departmentFilter) {
        return false;
      }
      if (q) {
        const hay = [
          r.name,
          r.code,
          r.email,
          r.phone,
          r.city,
          r.country,
          r.registration_no,
          r.company_name,
          r.department_name,
          r.description,
          r.start_time,
          r.end_time,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [section, companies, departments, designations, shifts, search, statusFilter, companyFilter, departmentFilter]);

  const titleLabel =
    section === "company"
      ? "Company"
      : section === "departments"
        ? "Department"
        : section === "designations"
          ? "Designation"
          : "Office Shift";

  const selectClass =
    "h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none transition hover:border-accent/50 focus:border-accent cursor-pointer";

  return (
    <div className="space-y-4">
      {/* Professional Filter Bar */}
      <FilterPanel>
        <FilterSearchRow
          value={search}
          onChange={setSearch}
          placeholder={
            section === "company"
              ? "Search company name, city, email, phone, or CIN..."
              : section === "departments"
                ? "Search department name, code, or company..."
                : section === "designations"
                  ? "Search designation, department, or company..."
                  : "Search shift name, timings, or company..."
          }
          right={
            canManage ? (
              <button
                type="button"
                onClick={openAdd}
                className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus size={14} />
                Create {titleLabel}
              </button>
            ) : null
          }
        />

        <FilterControlsRow
          controls={
            <>
              {section !== "company" ? (
                <select
                  aria-label="Filter by company"
                  value={companyFilter}
                  onChange={(e) => setCompanyFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : null}

              {section === "designations" ? (
                <select
                  aria-label="Filter by department"
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              ) : null}

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className={selectClass}
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </>
          }
        />

        <FilterSummaryBar
          hasActiveFilters={hasActiveFilters}
          onReset={clearFilters}
          metrics={[
            { label: `showing of ${totalCount}`, value: filteredRows.length, highlight: hasActiveFilters },
          ]}
        />
      </FilterPanel>

      {/* Data Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
              {section === "company" ? (
                <tr>
                  <th className="px-5 py-3">Company</th>
                  <th className="px-4 py-3">Phone &amp; Email</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              ) : section === "departments" ? (
                <tr>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              ) : section === "designations" ? (
                <tr>
                  <th className="px-5 py-3">Designation</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              ) : (
                <tr>
                  <th className="px-5 py-3">Shift Name</th>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Timings</th>
                  <th className="px-4 py-3">Workdays</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-line">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={section === "office-shift" ? 6 : 5} className="px-5 py-12 text-center text-muted">
                    {hasActiveFilters
                      ? `No ${titleLabel.toLowerCase()} records match your active filters.`
                      : `No ${titleLabel.toLowerCase()} records created yet. Click “Create ${titleLabel}” to add one.`}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row: any) => (
                  <tr key={row.id} className="transition-colors hover:bg-surface-muted/40">
                    {section === "company" ? (
                      <>
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-ink">{row.name}</div>
                          {row.registration_no ? (
                            <div className="font-mono text-[11px] text-muted">{row.registration_no}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 text-muted">
                          <div className="text-ink">{row.phone || "—"}</div>
                          <div className="text-[11px]">{row.email || "—"}</div>
                        </td>
                        <td className="px-4 py-3.5 text-muted">
                          {[row.city, row.country].filter(Boolean).join(", ") || "—"}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                              row.status || "active",
                            )}`}
                          >
                            {row.status || "active"}
                          </span>
                        </td>
                      </>
                    ) : section === "departments" ? (
                      <>
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-ink">{row.name}</div>
                          {row.description ? (
                            <div className="text-[11px] text-muted line-clamp-1">{row.description}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 font-mono font-semibold text-accent">{row.code || "—"}</td>
                        <td className="px-4 py-3.5 text-muted">{row.company_name || "All Companies"}</td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                              row.status || "active",
                            )}`}
                          >
                            {row.status || "active"}
                          </span>
                        </td>
                      </>
                    ) : section === "designations" ? (
                      <>
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-ink">{row.name}</div>
                          {row.description ? (
                            <div className="text-[11px] text-muted line-clamp-1">{row.description}</div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 text-ink font-medium">{row.department_name || "General"}</td>
                        <td className="px-4 py-3.5 text-muted">{row.company_name || "All Companies"}</td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                              row.status || "active",
                            )}`}
                          >
                            {row.status || "active"}
                          </span>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-5 py-3.5 font-semibold text-ink">{row.name}</td>
                        <td className="px-4 py-3.5 text-muted">{row.company_name || "All Companies"}</td>
                        <td className="px-4 py-3.5 font-mono text-ink whitespace-nowrap">
                          <div>
                            {row.start_time} – {row.end_time}{" "}
                            <span className="text-[11px] text-muted">({row.grace_minutes}m late grace)</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 font-sans">
                            {row.lock_clockout_until_shift_end !== false ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                                <Lock size={10} />
                                Shift Lock ({row.early_clockout_grace_minutes ?? 15}m early grace)
                              </span>
                            ) : (
                              <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-medium text-muted">
                                Flexible clock-out
                              </span>
                            )}
                            {row.min_shift_minutes ? (
                              <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-mono text-muted">
                                Min {row.min_shift_minutes}m
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="inline-flex items-center gap-1">
                            {WEEK_DAYS.map((day) => {
                              const active =
                                Array.isArray(row.weekly_schedule) &&
                                row.weekly_schedule.map((x: string) => String(x).toLowerCase()).includes(day.key);
                              return (
                                <span
                                  key={day.key}
                                  title={day.label}
                                  className={`grid size-6 place-items-center rounded-md text-[10.5px] font-bold ${
                                    active
                                      ? "bg-accent text-accent-ink shadow-2xs"
                                      : "border border-line bg-bg text-muted/60"
                                  }`}
                                >
                                  {day.short}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                              row.status || "active",
                            )}`}
                          >
                            {row.status || "active"}
                          </span>
                        </td>
                      </>
                    )}
                    <td className="px-5 py-3.5 text-right">
                      {canManage ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(row)}
                            className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-accent hover:bg-accent-soft cursor-pointer"
                            title={`Edit ${titleLabel}`}
                            aria-label={`Edit ${titleLabel}`}
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(row.id)}
                            className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            title={`Delete ${titleLabel}`}
                            aria-label={`Delete ${titleLabel}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted">View only</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">
                {editing ? `Edit ${titleLabel}` : `Create ${titleLabel}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {section === "company" ? (
              <div className="space-y-3">
                <input
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="Company Name *"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    placeholder="Phone"
                    className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                  <input
                    type="email"
                    value={cEmail}
                    onChange={(e) => setCEmail(e.target.value)}
                    placeholder="Email"
                    className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    value={cCountry}
                    onChange={(e) => setCCountry(e.target.value)}
                    placeholder="Country"
                    className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                  <input
                    value={cCity}
                    onChange={(e) => setCCity(e.target.value)}
                    placeholder="City"
                    className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <input
                  value={cRegNo}
                  onChange={(e) => setCRegNo(e.target.value)}
                  placeholder="CIN / Registration #"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                <input
                  value={cAddress}
                  onChange={(e) => setCAddress(e.target.value)}
                  placeholder="Registered Address"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                {editing ? (
                  <select
                    value={cStatus}
                    onChange={(e) => setCStatus(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                ) : null}
              </div>
            ) : section === "departments" || section === "designations" ? (
              <div className="space-y-3">
                <input
                  required
                  value={dName}
                  onChange={(e) => setDName(e.target.value)}
                  placeholder={`${titleLabel} Name *`}
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                {section === "departments" ? (
                  <input
                    value={dCode}
                    onChange={(e) => setDCode(e.target.value.toUpperCase())}
                    placeholder="Code (e.g. OPS, WH)"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
                  />
                ) : (
                  <select
                    value={dDepartmentId}
                    onChange={(e) => setDDepartmentId(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="">All Departments</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={dCompanyId}
                  onChange={(e) => setDCompanyId(e.target.value)}
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                >
                  <option value="">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={2}
                  value={dDesc}
                  onChange={(e) => setDDesc(e.target.value)}
                  placeholder="Description"
                  className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-ink outline-none focus:border-accent"
                />
                {editing ? (
                  <select
                    value={dStatus}
                    onChange={(e) => setDStatus(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  required
                  value={sName}
                  onChange={(e) => setSName(e.target.value)}
                  placeholder="Shift Name * (e.g. Morning Shift)"
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                <select
                  value={sCompanyId}
                  onChange={(e) => setSCompanyId(e.target.value)}
                  className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                >
                  <option value="">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-muted">Start Time *</div>
                    <TimePicker value={sStart} onChange={setSStart} placeholder="Start" triggerClassName="h-9" />
                  </div>
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-muted">End Time *</div>
                    <TimePicker value={sEnd} onChange={setSEnd} placeholder="End" triggerClassName="h-9" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-muted">Grace (min)</label>
                    <input
                      type="number"
                      min="0"
                      max="180"
                      value={sGrace}
                      onChange={(e) => setSGrace(e.target.value)}
                      className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-muted">Working Days</div>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEK_DAYS.map((day) => {
                      const on = sDays.includes(day.key);
                      return (
                        <button
                          key={day.key}
                          type="button"
                          onClick={() =>
                            setSDays((prev) =>
                              on ? prev.filter((x) => x !== day.key) : [...prev, day.key],
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                            on
                              ? "border-accent bg-accent text-accent-ink"
                              : "border-line bg-surface text-muted hover:text-ink"
                          }`}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* Shift Clock-Out Lock Policy */}
                <div className="space-y-3 rounded-2xl border border-line bg-bg/50 p-3.5">
                  <label className="flex items-start gap-2.5 text-xs font-semibold text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sLockClockout}
                      onChange={(e) => setSLockClockout(e.target.checked)}
                      className="mt-0.5 size-4 accent-accent cursor-pointer"
                    />
                    <span>
                      Lock self clock-out until shift ends
                      <span className="mt-0.5 block text-[11px] font-normal text-muted">
                        Prevents early QR self clock-out before shift completion unless overridden with Manager PIN.
                      </span>
                    </span>
                  </label>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-muted">
                        Early Clock-Out Grace (min)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="180"
                        value={sEarlyGrace}
                        onChange={(e) => setSEarlyGrace(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-muted">
                        Min Shift Duration (min, optional)
                      </label>
                      <input
                        type="number"
                        min="30"
                        max="1440"
                        placeholder="Auto from start/end"
                        value={sMinShift}
                        onChange={(e) => setSMinShift(e.target.value)}
                        className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                </div>
                {editing ? (
                  <select
                    value={sStatus}
                    onChange={(e) => setSStatus(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                ) : null}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

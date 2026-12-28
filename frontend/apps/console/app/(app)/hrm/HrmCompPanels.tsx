"use client";

import { currentMonthIST, todayDateIST } from "@selfx/types";
import {
  confirmAction,
  DatePicker,
  FilterControlsRow,
  FilterPanel,
  FilterSearchRow,
  FilterSummaryBar,
} from "@selfx/ui";
import { CheckCircle2, Edit2, Play, Plus, Printer, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  formatInr,
  hrmCsrf,
  hrmStatusPillClass,
  type HrmCompany,
  type HrmDepartment,
  type HrmEmployee,
} from "./HrmWorkspace";

const MONTH_OPTIONS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

export function HrmCompPanels({
  section,
  companies,
  departments,
  employees,
  canManage = true,
  onReload,
  notify,
}: {
  section: "holidays" | "payroll" | "contracts";
  companies: HrmCompany[];
  departments: HrmDepartment[];
  employees: HrmEmployee[];
  canManage?: boolean;
  onReload: () => Promise<void>;
  notify: (text: string, kind?: "ok" | "err") => void;
}) {
  const [holidays, setHolidays] = useState<any[]>([]);
  const [payrolls, setPayrolls] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [sectionError, setSectionError] = useState<string | null>(null);

  // Holidays filters & modal
  const [hSearch, setHSearch] = useState("");
  const [hCompanyFilter, setHCompanyFilter] = useState("");
  const [hTypeFilter, setHTypeFilter] = useState("");
  const [hYearFilter, setHYearFilter] = useState("");
  const [hModalOpen, setHModalOpen] = useState(false);
  const [editingHoliday, setEditingHoliday] = useState<any | null>(null);
  const [hTitle, setHTitle] = useState("");
  const [hCompanyId, setHCompanyId] = useState("");
  const [hStart, setHStart] = useState(() => todayDateIST());
  const [hEnd, setHEnd] = useState(() => todayDateIST());
  const [hOpt, setHOpt] = useState(false);

  // Payroll filters & modals
  const [payMonth, setPayMonth] = useState(() => currentMonthIST());
  const [pSearch, setPSearch] = useState("");
  const [pDeptFilter, setPDeptFilter] = useState("");
  const [pStatusFilter, setPStatusFilter] = useState("");
  const [editPay, setEditPay] = useState<any | null>(null);
  const [pAllowances, setPAllowances] = useState("0");
  const [pBonus, setPBonus] = useState("0");
  const [pDeductions, setPDeductions] = useState("0");
  const [pStatus, setPStatus] = useState("draft");
  const [payslipModal, setPayslipModal] = useState<any | null>(null);
  const [payConfirmTarget, setPayConfirmTarget] = useState<any | null>(null);
  const [payMethod, setPayMethod] = useState("bank_transfer");
  const [payRef, setPayRef] = useState("");
  const [markingPaid, setMarkingPaid] = useState(false);

  // Contracts filters & modal
  const [cSearch, setCSearch] = useState("");
  const [cTypeFilter, setCTypeFilter] = useState("");
  const [cStatusFilter, setCStatusFilter] = useState("");
  const [cModalOpen, setCModalOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<any | null>(null);
  const [cEmpId, setCEmpId] = useState("");
  const [cTitle, setCTitle] = useState("");
  const [cType, setCType] = useState("permanent");
  const [cStatus, setCStatus] = useState("active");
  const [cStart, setCStart] = useState(() => todayDateIST());
  const [cEnd, setCEnd] = useState("");
  const [cCompRupees, setCCompRupees] = useState("25000");
  const [cTerms, setCTerms] = useState("");

  const loadData = useCallback(async () => {
    setSectionError(null);
    try {
      if (section === "holidays") {
        const res = await fetch("/api/v1/hrm/holidays", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const b = await res.json().catch(() => null);
        if (res.ok) setHolidays(Array.isArray(b?.data) ? b.data : []);
        else setSectionError(b?.error?.message || b?.message || "Could not load holidays.");
      } else if (section === "payroll") {
        const res = await fetch(`/api/v1/hrm/payrolls?pay_month=${encodeURIComponent(payMonth)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const b = await res.json().catch(() => null);
        if (res.ok) setPayrolls(Array.isArray(b?.data) ? b.data : []);
        else setSectionError(b?.error?.message || b?.message || "Could not load payroll records.");
      } else {
        const res = await fetch("/api/v1/hrm/contracts", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        const b = await res.json().catch(() => null);
        if (res.ok) setContracts(Array.isArray(b?.data) ? b.data : []);
        else setSectionError(b?.error?.message || b?.message || "Could not load contracts.");
      }
    } catch {
      setSectionError("Network error while loading HRM data.");
    }
  }, [section, payMonth]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectClass =
    "h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none transition hover:border-accent/50 focus:border-accent cursor-pointer";

  const holidayYears = useMemo(() => {
    const cur = new Date().getFullYear();
    const set = new Set<string>([String(cur - 1), String(cur), String(cur + 1)]);
    for (const h of holidays) {
      if (h.start_date) set.add(String(h.start_date).slice(0, 4));
    }
    return Array.from(set).sort().reverse();
  }, [holidays]);

  const filteredHolidays = useMemo(() => {
    const q = hSearch.trim().toLowerCase();
    return holidays.filter((h) => {
      if (hCompanyFilter && String(h.company_id || "") !== hCompanyFilter) return false;
      if (hTypeFilter === "mandatory" && h.is_optional) return false;
      if (hTypeFilter === "optional" && !h.is_optional) return false;
      if (hYearFilter && !String(h.start_date || "").startsWith(hYearFilter)) return false;
      if (q) {
        const hay = [h.title, h.company_name, h.description, h.start_date].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [holidays, hSearch, hCompanyFilter, hTypeFilter, hYearFilter]);

  const filteredPayrolls = useMemo(() => {
    const q = pSearch.trim().toLowerCase();
    return payrolls.filter((p) => {
      if (pDeptFilter && String(p.department_name || "") !== pDeptFilter) return false;
      if (pStatusFilter && String(p.status || "").toLowerCase() !== pStatusFilter) return false;
      if (q) {
        const hay = [p.first_name, p.last_name, p.employee_code, p.employee_email, p.department_name]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [payrolls, pSearch, pDeptFilter, pStatusFilter]);

  const filteredContracts = useMemo(() => {
    const q = cSearch.trim().toLowerCase();
    return contracts.filter((c) => {
      if (cTypeFilter && String(c.contract_type || "") !== cTypeFilter) return false;
      if (cStatusFilter && String(c.status || "active").toLowerCase() !== cStatusFilter) return false;
      if (q) {
        const hay = [c.contract_number, c.title, c.first_name, c.last_name, c.employee_code, c.terms]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [contracts, cSearch, cTypeFilter, cStatusFilter]);

  const [payYearPart, payMonthPart] = payMonth.split("-");
  const payYearOptions = useMemo(() => {
    const y = new Date().getFullYear();
    return [y - 2, y - 1, y, y + 1].map(String);
  }, []);

  function openAddHoliday() {
    setEditingHoliday(null);
    setHTitle("");
    setHCompanyId(companies[0]?.id || "");
    const today = todayDateIST();
    setHStart(today);
    setHEnd(today);
    setHOpt(false);
    setHModalOpen(true);
  }

  function openEditHoliday(h: any) {
    setEditingHoliday(h);
    setHTitle(h.title || "");
    setHCompanyId(h.company_id || "");
    setHStart(h.start_date || todayDateIST());
    setHEnd(h.end_date || h.start_date || todayDateIST());
    setHOpt(Boolean(h.is_optional));
    setHModalOpen(true);
  }

  function openAddContract() {
    setEditingContract(null);
    setCEmpId(employees[0]?.id || "");
    setCTitle("");
    setCType("permanent");
    setCStatus("active");
    setCStart(todayDateIST());
    setCEnd("");
    setCCompRupees("25000");
    setCTerms("");
    setCModalOpen(true);
  }

  function openEditContract(c: any) {
    setEditingContract(c);
    setCEmpId(c.employee_id || "");
    setCTitle(c.title || "");
    setCType(c.contract_type || "permanent");
    setCStatus(c.status || "active");
    setCStart(c.start_date || todayDateIST());
    setCEnd(c.end_date || "");
    setCCompRupees(String(Math.round((c.compensation_paise || 0) / 100)));
    setCTerms(c.terms || "");
    setCModalOpen(true);
  }

  /* 1. HOLIDAYS */
  if (section === "holidays") {
    const hasFilters = Boolean(hSearch.trim() || hCompanyFilter || hTypeFilter || hYearFilter);
    return (
      <div className="space-y-4">
        {sectionError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {sectionError}
          </div>
        ) : null}
        <FilterPanel>
          <FilterSearchRow
            value={hSearch}
            onChange={setHSearch}
            placeholder="Search holiday title, company, or date..."
            right={
              canManage ? (
                <button
                  type="button"
                  onClick={openAddHoliday}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Plus size={14} /> Add Holiday
                </button>
              ) : null
            }
          />
          <FilterControlsRow
            controls={
              <>
                <select
                  aria-label="Filter by company"
                  value={hCompanyFilter}
                  onChange={(e) => setHCompanyFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Companies</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by holiday type"
                  value={hTypeFilter}
                  onChange={(e) => setHTypeFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">Mandatory &amp; Optional</option>
                  <option value="mandatory">Mandatory</option>
                  <option value="optional">Optional / Floating</option>
                </select>
                <select
                  aria-label="Filter by year"
                  value={hYearFilter}
                  onChange={(e) => setHYearFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Years</option>
                  {holidayYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </>
            }
          />
          <FilterSummaryBar
            hasActiveFilters={hasFilters}
            onReset={() => {
              setHSearch("");
              setHCompanyFilter("");
              setHTypeFilter("");
              setHYearFilter("");
            }}
            metrics={[
              {
                label: `holidays showing of ${holidays.length}`,
                value: filteredHolidays.length,
                highlight: hasFilters,
              },
            ]}
          />
        </FilterPanel>

        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Holiday Title</th>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Date Range</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredHolidays.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-muted">
                      {hasFilters ? "No holidays match your filters." : "No holidays published yet."}
                    </td>
                  </tr>
                ) : (
                  filteredHolidays.map((h) => (
                    <tr key={h.id} className="transition-colors hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-semibold text-ink">{h.title}</td>
                      <td className="px-4 py-3.5 text-muted">{h.company_name || "All Companies"}</td>
                      <td className="px-4 py-3.5 font-mono text-muted whitespace-nowrap">
                        {h.start_date} → {h.end_date}
                      </td>
                      <td className="px-4 py-3.5">
                        {h.is_optional ? (
                          <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                            Optional
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                            Mandatory
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {canManage ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditHoliday(h)}
                              title="Edit Holiday"
                              aria-label="Edit Holiday"
                              className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-accent hover:bg-accent-soft cursor-pointer"
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const confirmed = await confirmAction({
                                  title: "Delete holiday?",
                                  message: `Delete holiday "${h.title}"?`,
                                  confirmLabel: "Delete",
                                  tone: "danger",
                                });
                                if (!confirmed) return;
                                const r = await fetch(`/api/v1/hrm/holidays/${h.id}`, {
                                  method: "DELETE",
                                  credentials: "include",
                                  headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
                                });
                                if (r.ok) {
                                  notify("Holiday removed.");
                                  await Promise.all([loadData(), onReload()]);
                                } else {
                                  const errBody = await r.json().catch(() => null);
                                  notify(errBody?.error?.message || errBody?.message || "Could not remove holiday.", "err");
                                }
                              }}
                              title="Delete Holiday"
                              aria-label="Delete Holiday"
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
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {hModalOpen ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                const url = editingHoliday
                  ? `/api/v1/hrm/holidays/${editingHoliday.id}`
                  : "/api/v1/hrm/holidays";
                const res = await fetch(url, {
                  method: editingHoliday ? "PUT" : "POST",
                  credentials: "include",
                  headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                    "X-XSRF-TOKEN": hrmCsrf(),
                  },
                  body: JSON.stringify({
                    title: hTitle.trim(),
                    company_id: hCompanyId || null,
                    start_date: hStart,
                    end_date: hEnd,
                    is_optional: hOpt,
                  }),
                });
                const b = await res.json().catch(() => null);
                if (res.ok) {
                  setHModalOpen(false);
                  setEditingHoliday(null);
                  setHTitle("");
                  notify(editingHoliday ? "Holiday updated." : "Holiday published.");
                  await Promise.all([loadData(), onReload()]);
                } else {
                  notify(b?.error?.message || "Could not save holiday.", "err");
                }
              }}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-sm font-semibold text-ink">
                  {editingHoliday ? "Edit Company Holiday" : "Publish Company Holiday"}
                </h3>
                <button
                  type="button"
                  onClick={() => setHModalOpen(false)}
                  aria-label="Close modal"
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <input
                required
                value={hTitle}
                onChange={(e) => setHTitle(e.target.value)}
                placeholder="Holiday Title * (e.g. Republic Day)"
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
              />
              <select
                value={hCompanyId}
                onChange={(e) => setHCompanyId(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="">All Companies</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="mb-1 text-xs font-semibold text-ink">Start Date *</div>
                  <DatePicker
                    value={hStart}
                    onChange={(v) => {
                      setHStart(v);
                      if (v && hEnd && v > hEnd) setHEnd(v);
                    }}
                    placeholder="Start date"
                  />
                </div>
                <div>
                  <div className="mb-1 text-xs font-semibold text-ink">End Date *</div>
                  <DatePicker value={hEnd} onChange={setHEnd} placeholder="End date" />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={hOpt}
                  onChange={(e) => setHOpt(e.target.checked)}
                  className="size-4 accent-accent cursor-pointer"
                />
                Optional / Floating Holiday
              </label>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setHModalOpen(false)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  {editingHoliday ? "Update Holiday" : "Save Holiday"}
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    );
  }

  /* 2. PAYROLL */
  if (section === "payroll") {
    const hasFilters = Boolean(pSearch.trim() || pDeptFilter || pStatusFilter);
    return (
      <div className="space-y-4">
        {sectionError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
            {sectionError}
          </div>
        ) : null}
        <FilterPanel>
          <FilterSearchRow
            value={pSearch}
            onChange={setPSearch}
            placeholder="Search employee name, code, email, or department..."
            right={
              canManage ? (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch("/api/v1/hrm/payrolls/generate", {
                      method: "POST",
                      credentials: "include",
                      headers: {
                        Accept: "application/json",
                        "Content-Type": "application/json",
                        "X-XSRF-TOKEN": hrmCsrf(),
                      },
                      body: JSON.stringify({ pay_month: payMonth }),
                    });
                    const b = await res.json().catch(() => null);
                    if (res.ok) {
                      notify(
                        `Payroll generated for ${payMonth}: ${b?.data?.created ?? 0} created, ${b?.data?.updated ?? 0} updated.`,
                      );
                      await Promise.all([loadData(), onReload()]);
                    } else {
                      notify(b?.error?.message || b?.message || "Could not generate monthly payroll.", "err");
                    }
                  }}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Play size={13} /> Generate Monthly Payroll
                </button>
              ) : null
            }
          />

          <FilterControlsRow
            controls={
              <>
                <div className="inline-flex items-center gap-1.5">
                  <select
                    aria-label="Pay month"
                    value={payMonthPart || "01"}
                    onChange={(e) => setPayMonth(`${payYearPart}-${e.target.value}`)}
                    className={selectClass}
                  >
                    {MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Pay year"
                    value={payYearPart || String(new Date().getFullYear())}
                    onChange={(e) => setPayMonth(`${e.target.value}-${payMonthPart || "01"}`)}
                    className={`${selectClass} font-mono`}
                  >
                    {payYearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <select
                  aria-label="Filter by department"
                  value={pDeptFilter}
                  onChange={(e) => setPDeptFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by status"
                  value={pStatusFilter}
                  onChange={(e) => setPStatusFilter(e.target.value)}
                  className={selectClass}
                >
                  <option value="">All Statuses</option>
                  <option value="draft">Draft</option>
                  <option value="approved">Approved</option>
                  <option value="paid">Paid</option>
                </select>
              </>
            }
          />

          <FilterSummaryBar
            hasActiveFilters={hasFilters}
            onReset={() => {
              setPSearch("");
              setPDeptFilter("");
              setPStatusFilter("");
            }}
            metrics={[
              {
                label: `payroll rows for ${payMonth}`,
                value: filteredPayrolls.length,
                highlight: hasFilters,
              },
            ]}
          />
        </FilterPanel>

        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-5 py-3">Employee &amp; Department</th>
                  <th className="px-4 py-3">Attendance / Leaves</th>
                  <th className="px-4 py-3 text-right">Base Salary</th>
                  <th className="px-4 py-3 text-right">Add / Deduct</th>
                  <th className="px-4 py-3 text-right">Net Pay</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredPayrolls.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-12 text-center text-muted">
                      {hasFilters
                        ? "No payroll records match your filters."
                        : `No payroll rows generated for ${payMonth}. Click “Generate Monthly Payroll” to calculate from salaries, attendance, and unpaid leaves.`}
                    </td>
                  </tr>
                ) : (
                  filteredPayrolls.map((p) => (
                    <tr key={p.id} className="transition-colors hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5">
                        <div className="font-semibold text-ink">
                          {p.first_name} {p.last_name || ""}{" "}
                          <span className="font-mono text-[11px] font-normal text-muted">
                            ({p.employee_code})
                          </span>
                        </div>
                        <div className="text-[11px] text-muted">
                          {p.department_name || "Unassigned Dept"}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-muted whitespace-nowrap">
                        {p.present_days}/{p.working_days}d present · {p.unpaid_leave_days}d unpaid
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-ink">
                        {formatInr(p.base_salary_paise)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-muted whitespace-nowrap">
                        +{formatInr((p.allowances_paise || 0) + (p.bonus_paise || 0))} / -
                        {formatInr((p.deductions_paise || 0) + (p.unpaid_leave_deduction_paise || 0))}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold tabular-nums text-ink">
                        {formatInr(p.net_pay_paise)}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                            p.status,
                          )}`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPayslipModal(p)}
                            className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-muted cursor-pointer"
                            title="View Payslip"
                            aria-label="View Payslip"
                          >
                            <Printer size={13} />
                          </button>
                          {canManage && p.status !== "paid" ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditPay(p);
                                  setPAllowances(String((p.allowances_paise || 0) / 100));
                                  setPBonus(String((p.bonus_paise || 0) / 100));
                                  setPDeductions(String((p.deductions_paise || 0) / 100));
                                  setPStatus(p.status || "draft");
                                }}
                                className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-accent hover:bg-accent-soft cursor-pointer"
                                title="Adjust Payroll"
                                aria-label="Adjust Payroll"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPayConfirmTarget(p);
                                  setPayMethod("bank_transfer");
                                  setPayRef(`PAY-${payMonth}-${p.employee_code || p.id.slice(0, 6)}`);
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                              >
                                <CheckCircle2 size={12} /> Pay
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Adjust Payroll Modal */}
        {editPay ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                const res = await fetch(`/api/v1/hrm/payrolls/${editPay.id}`, {
                  method: "PUT",
                  credentials: "include",
                  headers: {
                    Accept: "application/json",
                    "Content-Type": "application/json",
                    "X-XSRF-TOKEN": hrmCsrf(),
                  },
                  body: JSON.stringify({
                    allowances_paise: Math.round((Number(pAllowances) || 0) * 100),
                    bonus_paise: Math.round((Number(pBonus) || 0) * 100),
                    deductions_paise: Math.round((Number(pDeductions) || 0) * 100),
                    status: pStatus,
                  }),
                });
                if (res.ok) {
                  setEditPay(null);
                  notify("Payroll adjustments saved.");
                  await Promise.all([loadData(), onReload()]);
                } else {
                  const errBody = await res.json().catch(() => null);
                  notify(errBody?.error?.message || errBody?.message || "Could not save payroll adjustments.", "err");
                }
              }}
              className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-sm font-semibold text-ink">Adjust Payroll · {editPay.first_name}</h3>
                <button
                  type="button"
                  onClick={() => setEditPay(null)}
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <label className="block text-xs font-semibold text-ink">
                Allowances (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={pAllowances}
                  onChange={(e) => setPAllowances(e.target.value)}
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Bonus (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={pBonus}
                  onChange={(e) => setPBonus(e.target.value)}
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Other Deductions (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={pDeductions}
                  onChange={(e) => setPDeductions(e.target.value)}
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Run Status
                <select
                  value={pStatus}
                  onChange={(e) => setPStatus(e.target.value)}
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink cursor-pointer"
                >
                  <option value="draft">Draft</option>
                  <option value="approved">Approved</option>
                </select>
              </label>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setEditPay(null)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {/* Mark Payroll Paid Confirmation Modal */}
        {payConfirmTarget ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <form
              onSubmit={async (e: FormEvent) => {
                e.preventDefault();
                setMarkingPaid(true);
                try {
                  const r = await fetch(`/api/v1/hrm/payrolls/${payConfirmTarget.id}/mark-paid`, {
                    method: "POST",
                    credentials: "include",
                    headers: {
                      Accept: "application/json",
                      "Content-Type": "application/json",
                      "X-XSRF-TOKEN": hrmCsrf(),
                    },
                    body: JSON.stringify({
                      payment_method: payMethod,
                      payment_reference: payRef.trim() || `PAY-${payMonth}`,
                    }),
                  });
                  const body = await r.json().catch(() => null);
                  if (r.ok) {
                    setPayConfirmTarget(null);
                    notify(`Payroll marked as paid for ${payConfirmTarget.first_name}.`);
                    await Promise.all([loadData(), onReload()]);
                  } else {
                    notify(body?.error?.message || body?.message || "Could not mark payroll as paid.", "err");
                  }
                } finally {
                  setMarkingPaid(false);
                }
              }}
              className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-start justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Confirm Payroll Payout</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {payConfirmTarget.first_name} {payConfirmTarget.last_name || ""} ({payConfirmTarget.employee_code}) · {payMonth}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPayConfirmTarget(null)}
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/35">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Net Take-Home Amount
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-900 dark:text-emerald-100">
                  {formatInr(payConfirmTarget.net_pay_paise)}
                </p>
                <p className="mt-1 text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                  Marking as paid locks this payslip and records an immutable payroll disbursement audit entry.
                </p>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-semibold text-ink">
                  Payment Method
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink cursor-pointer"
                  >
                    <option value="bank_transfer">Bank Transfer (NEFT / IMPS)</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Payment Reference / UTR
                  <input
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder={`PAY-${payMonth}`}
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  disabled={markingPaid}
                  onClick={() => setPayConfirmTarget(null)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={markingPaid}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 size={13} />
                  {markingPaid ? "Recording..." : "Confirm & Mark Paid"}
                </button>
              </div>
            </form>
          </div>
        ) : null}

        {/* Payslip Preview Modal */}
        {payslipModal ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    Monthly Salary Payslip · {payslipModal.pay_month}
                  </h3>
                  <p className="text-xs text-muted">
                    {payslipModal.first_name} {payslipModal.last_name || ""} ({payslipModal.employee_code})
                    {payslipModal.department_name ? ` · ${payslipModal.department_name}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPayslipModal(null)}
                  className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted">Base Salary</span>
                  <span className="font-mono font-semibold text-ink">
                    {formatInr(payslipModal.base_salary_paise)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Allowances</span>
                  <span className="font-mono text-emerald-600">+{formatInr(payslipModal.allowances_paise)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Bonus</span>
                  <span className="font-mono text-emerald-600">+{formatInr(payslipModal.bonus_paise)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Unpaid Leave Deduction ({payslipModal.unpaid_leave_days}d)</span>
                  <span className="font-mono text-rose-600">
                    -{formatInr(payslipModal.unpaid_leave_deduction_paise)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Other Deductions</span>
                  <span className="font-mono text-rose-600">-{formatInr(payslipModal.deductions_paise)}</span>
                </div>
                <div className="flex justify-between border-t border-line pt-2.5 text-sm font-bold text-ink">
                  <span>Net Take-Home Pay</span>
                  <span className="font-mono tabular-nums">{formatInr(payslipModal.net_pay_paise)}</span>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setPayslipModal(null)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  <Printer size={13} /> Print Payslip
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  /* 3. CONTRACTS */
  const hasContractFilters = Boolean(cSearch.trim() || cTypeFilter || cStatusFilter);
  return (
    <div className="space-y-4">
      {sectionError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {sectionError}
        </div>
      ) : null}
      <FilterPanel>
        <FilterSearchRow
          value={cSearch}
          onChange={setCSearch}
          placeholder="Search contract #, title, employee name, or code..."
          right={
            canManage ? (
              <button
                type="button"
                onClick={openAddContract}
                className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
              >
                <Plus size={14} /> Add Contract
              </button>
            ) : null
          }
        />

        <FilterControlsRow
          controls={
            <>
              <select
                aria-label="Filter by contract type"
                value={cTypeFilter}
                onChange={(e) => setCTypeFilter(e.target.value)}
                className={selectClass}
              >
                <option value="">All Contract Types</option>
                <option value="permanent">Permanent</option>
                <option value="fixed_term">Fixed Term</option>
                <option value="probation">Probation</option>
                <option value="consultant">Consultant</option>
              </select>
              <select
                aria-label="Filter by status"
                value={cStatusFilter}
                onChange={(e) => setCStatusFilter(e.target.value)}
                className={selectClass}
              >
                <option value="">All Statuses</option>
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="terminated">Terminated</option>
              </select>
            </>
          }
        />

        <FilterSummaryBar
          hasActiveFilters={hasContractFilters}
          onReset={() => {
            setCSearch("");
            setCTypeFilter("");
            setCStatusFilter("");
          }}
          metrics={[
            {
              label: `contracts showing of ${contracts.length}`,
              value: filteredContracts.length,
              highlight: hasContractFilters,
            },
          ]}
        />
      </FilterPanel>

      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-bg/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <tr>
                <th className="px-5 py-3">Contract #</th>
                <th className="px-4 py-3">Employee &amp; Title</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Compensation</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredContracts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-muted">
                    {hasContractFilters
                      ? "No employment contracts match your filters."
                      : "No employment contracts created yet."}
                  </td>
                </tr>
              ) : (
                filteredContracts.map((c) => (
                  <tr key={c.id} className="transition-colors hover:bg-surface-muted/40">
                    <td className="px-5 py-3.5 font-mono font-semibold text-accent whitespace-nowrap">
                      {c.contract_number}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="font-semibold text-ink">{c.title}</div>
                      <div className="text-[11px] text-muted">
                        {c.first_name} {c.last_name || ""} ({c.employee_code})
                      </div>
                    </td>
                    <td className="px-4 py-3.5 capitalize text-muted whitespace-nowrap">
                      {String(c.contract_type).replaceAll("_", " ")}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-muted whitespace-nowrap">
                      {c.start_date} → {c.end_date || "Ongoing"}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${hrmStatusPillClass(
                          c.status || "active",
                        )}`}
                      >
                        {c.status || "active"}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-bold tabular-nums text-ink whitespace-nowrap">
                      {formatInr(c.compensation_paise)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {canManage ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditContract(c)}
                            title="Edit Contract"
                            aria-label="Edit Contract"
                            className="grid size-8 place-items-center rounded-lg border border-line bg-surface text-accent hover:bg-accent-soft cursor-pointer"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const confirmed = await confirmAction({
                                title: "Delete contract?",
                                message: `Delete contract ${c.contract_number}?`,
                                confirmLabel: "Delete",
                                tone: "danger",
                              });
                              if (!confirmed) return;
                              const r = await fetch(`/api/v1/hrm/contracts/${c.id}`, {
                                method: "DELETE",
                                credentials: "include",
                                headers: { Accept: "application/json", "X-XSRF-TOKEN": hrmCsrf() },
                              });
                              if (r.ok) {
                                notify("Contract removed.");
                                await Promise.all([loadData(), onReload()]);
                              } else {
                                const errBody = await r.json().catch(() => null);
                                notify(errBody?.error?.message || errBody?.message || "Could not remove contract.", "err");
                              }
                            }}
                            title="Delete Contract"
                            aria-label="Delete Contract"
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Contract Modal */}
      {cModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={async (e: FormEvent) => {
              e.preventDefault();
              const url = editingContract
                ? `/api/v1/hrm/contracts/${editingContract.id}`
                : "/api/v1/hrm/contracts";
              const res = await fetch(url, {
                method: editingContract ? "PUT" : "POST",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  "Content-Type": "application/json",
                  "X-XSRF-TOKEN": hrmCsrf(),
                },
                body: JSON.stringify({
                  employee_id: cEmpId,
                  title: cTitle.trim(),
                  contract_type: cType,
                  start_date: cStart,
                  end_date: cEnd || null,
                  compensation_paise: Math.max(0, Math.round((Number(cCompRupees) || 0) * 100)),
                  terms: cTerms.trim() || null,
                  status: cStatus,
                }),
              });
              const b = await res.json().catch(() => null);
              if (res.ok) {
                setCModalOpen(false);
                setEditingContract(null);
                setCTitle("");
                setCTerms("");
                notify(editingContract ? "Contract updated." : "Contract saved.");
                await Promise.all([loadData(), onReload()]);
              } else {
                notify(b?.error?.message || "Could not save contract.", "err");
              }
            }}
            className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-semibold text-ink">
                {editingContract
                  ? `Edit Contract · ${editingContract.contract_number}`
                  : "Create Employment Contract"}
              </h3>
              <button
                type="button"
                onClick={() => setCModalOpen(false)}
                aria-label="Close modal"
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            {!editingContract ? (
              <select
                required
                value={cEmpId}
                onChange={(e) => setCEmpId(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="">Select Employee</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.first_name} {e.last_name || ""} ({e.employee_code})
                  </option>
                ))}
              </select>
            ) : null}
            <input
              required
              value={cTitle}
              onChange={(e) => setCTitle(e.target.value)}
              placeholder="Contract Title * (e.g. Store Supervisor Agreement)"
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={cType}
                onChange={(e) => setCType(e.target.value)}
                className="h-9.5 rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="permanent">Permanent</option>
                <option value="fixed_term">Fixed Term</option>
                <option value="probation">Probation</option>
                <option value="consultant">Consultant</option>
              </select>
              <input
                required
                type="number"
                min="0"
                value={cCompRupees}
                onChange={(e) => setCCompRupees(e.target.value)}
                placeholder="Monthly Compensation (₹)"
                className="h-9.5 rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1 text-xs font-semibold text-ink">Start Date *</div>
                <DatePicker value={cStart} onChange={setCStart} placeholder="Start date" />
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-ink">End Date (optional)</div>
                <DatePicker value={cEnd} onChange={setCEnd} placeholder="Ongoing" />
              </div>
            </div>
            {editingContract ? (
              <select
                value={cStatus}
                onChange={(e) => setCStatus(e.target.value)}
                className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink cursor-pointer"
              >
                <option value="active">Active</option>
                <option value="expired">Expired</option>
                <option value="terminated">Terminated</option>
              </select>
            ) : null}
            <textarea
              rows={2}
              value={cTerms}
              onChange={(e) => setCTerms(e.target.value)}
              placeholder="Contract terms / notice period"
              className="w-full rounded-xl border border-line bg-surface p-3 text-xs text-ink outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setCModalOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-xl bg-accent-btn px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
              >
                {editingContract ? "Update Contract" : "Save Contract"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

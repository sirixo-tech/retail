"use client";

import { formatDateIST, formatTimeIST, parseServerDate, todayDateIST } from "@selfx/types";
import { DatePicker, notify } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Building2,
  Calendar,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type HubTab = "attendance" | "leave" | "details";

type StoreQrInfo = {
  store_id?: string;
  store_name: string;
  store_code?: string | null;
  address?: string | null;
  logo_url?: string | null;
  enabled: boolean;
};

function formatInr(paise: number | null | undefined): string {
  const val = (paise ?? 0) / 100;
  return `₹${val.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDuration(ms: number): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  return `${String(hrs).padStart(2, "0")}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
}

function formatCountdownCompact(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

function formatMinutesLabel(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return "—";
  return formatTimeIST(iso, { fallback: String(iso) });
}

function formatDatePretty(iso?: string | null): string {
  if (!iso) return "—";
  return formatDateIST(iso, { fallback: String(iso) });
}

function statusPillClass(status?: string | null): string {
  const s = String(status || "").toLowerCase();
  if (s === "present" || s === "approved" || s === "paid" || s === "active") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300";
  }
  if (s === "late" || s === "half_day" || s === "pending" || s === "draft") {
    return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300";
  }
  if (s === "absent" || s === "rejected" || s === "terminated" || s === "expired") {
    return "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300";
  }
  if (s === "on_leave") {
    return "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300";
  }
  return "border-line bg-surface-muted text-muted";
}

function resolveLogoUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:")) {
    return trimmed;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function getOptionalGeo(): Promise<{ latitude?: number; longitude?: number }> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve({});
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({}), 2200);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        });
      },
      () => {
        window.clearTimeout(timer);
        resolve({});
      },
      { enableHighAccuracy: false, timeout: 2000, maximumAge: 60000 },
    );
  });
}

export default function StaffCheckInHubPage() {
  const params = useParams<{ qrToken: string }>();
  const qrToken = typeof params?.qrToken === "string" ? decodeURIComponent(params.qrToken) : "";
  const storageKey = qrToken ? `selfx_staff_qr_token_${qrToken}` : "";

  // Live digital clock
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // QR validation state
  const [qrLoading, setQrLoading] = useState(true);
  const [qrInfo, setQrInfo] = useState<StoreQrInfo | null>(null);
  const [qrBlockedMsg, setQrBlockedMsg] = useState<string | null>(null);

  // Session state (strictly sessionStorage scoped to this QR token)
  const [hydrated, setHydrated] = useState(false);
  const [sessionToken, setSessionToken] = useState("");

  // Login state
  const [loginMethod, setLoginMethod] = useState<"password" | "otp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [mobile, setMobile] = useState("");
  const [otpStep, setOtpStep] = useState<"request" | "verify">("request");
  const [otpCode, setOtpCode] = useState("");
  const [maskedMobile, setMaskedMobile] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Hub state
  const [activeTab, setActiveTab] = useState<HubTab>("attendance");
  const [dashLoading, setDashLoading] = useState(false);
  const [dashboard, setDashboard] = useState<any | null>(null);
  const [dashboardLoadedAt, setDashboardLoadedAt] = useState<number>(() => Date.now());

  // Attendance punch state
  const [punchNote, setPunchNote] = useState("");
  const [punchBusy, setPunchBusy] = useState(false);

  // Emergency early clock-out (Manager PIN override) modal state
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overridePin, setOverridePin] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [overrideBusy, setOverrideBusy] = useState(false);

  // Leave request state
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [leaveStart, setLeaveStart] = useState(() => todayDateIST());
  const [leaveEnd, setLeaveEnd] = useState(() => todayDateIST());
  const [leaveHalfDay, setLeaveHalfDay] = useState(false);
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [cancellingLeaveId, setCancellingLeaveId] = useState<string | null>(null);

  // Payslip modal state
  const [activePayslip, setActivePayslip] = useState<any | null>(null);
  const [loadingPayslipId, setLoadingPayslipId] = useState<string | null>(null);

  // Hydrate token from sessionStorage
  useEffect(() => {
    if (typeof window !== "undefined" && storageKey) {
      setSessionToken(window.sessionStorage.getItem(storageKey) || "");
    }
    setHydrated(true);
  }, [storageKey]);

  // Verify Store Staff QR token on mount
  useEffect(() => {
    if (!qrToken) {
      setQrBlockedMsg("Invalid Store QR link. Scan the active Staff QR displayed at your store.");
      setQrLoading(false);
      return;
    }
    setQrLoading(true);
    setQrBlockedMsg(null);
    fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/info`, {
      headers: { Accept: "application/json" },
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          setQrInfo(null);
          setQrBlockedMsg(
            body?.error?.message ||
              body?.message ||
              "This Store Staff QR code is invalid, paused, or has been rotated. Scan the active Staff QR displayed at your store.",
          );
          return;
        }
        const d = body?.data ?? body;
        const enabled = d?.staff_qr_enabled !== false && d?.enabled !== false;
        if (!enabled) {
          setQrInfo(null);
          setQrBlockedMsg("Store Staff QR check-in is currently paused by your store manager.");
          return;
        }
        setQrInfo({
          store_id: d?.store?.id ?? d?.store_id,
          store_name: d?.store?.name ?? d?.store_name ?? "Store Branch",
          store_code: d?.store?.code ?? d?.store_code ?? null,
          address: d?.store?.address ?? d?.address ?? null,
          logo_url: resolveLogoUrl(d?.store?.logo_url ?? d?.logo_url),
          enabled: true,
        });
      })
      .catch(() => {
        setQrBlockedMsg("Unable to verify Store QR right now. Check your network connection and scan again.");
      })
      .finally(() => setQrLoading(false));
  }, [qrToken]);

  const loadDashboard = useCallback(
    async (tok: string) => {
      if (!tok || !qrToken) return;
      setDashLoading(true);
      try {
        const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/hub`, {
          headers: {
            Accept: "application/json",
            "X-Staff-Qr-Token": tok,
          },
        });
        if (res.status === 401 || res.status === 403) {
          if (typeof window !== "undefined" && storageKey) {
            window.sessionStorage.removeItem(storageKey);
          }
          setSessionToken("");
          setDashboard(null);
          if (res.status === 403) {
            const b = await res.json().catch(() => null);
            setQrBlockedMsg(
              b?.error?.message || "This Store Staff QR was rotated or disabled. Please scan the active store QR.",
            );
          }
          return;
        }
        const body = await res.json().catch(() => null);
        if (res.ok && body?.data) {
          setDashboard(body.data);
          setDashboardLoadedAt(Date.now());
          const balances = Array.isArray(body.data?.leaves?.leave_types)
            ? body.data.leaves.leave_types
            : Array.isArray(body.data?.leave_balances)
              ? body.data.leave_balances
              : [];
          if (balances[0]?.id && !leaveTypeId) {
            setLeaveTypeId(String(balances[0].id));
          }
        }
      } catch {
        notify.error("Could not refresh your Staff Check-In workspace.");
      } finally {
        setDashLoading(false);
      }
    },
    [qrToken, storageKey, leaveTypeId],
  );

  useEffect(() => {
    if (hydrated && qrInfo?.enabled && sessionToken) {
      void loadDashboard(sessionToken);
    }
  }, [hydrated, qrInfo?.enabled, sessionToken, loadDashboard]);

  async function handlePasswordLogin(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/login`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Invalid work email or password.");
        return;
      }
      const nextToken = String(body?.data?.token || "");
      if (!nextToken) {
        setAuthError("Sign-in succeeded without a session token. Please try again.");
        return;
      }
      if (typeof window !== "undefined" && storageKey) {
        window.sessionStorage.setItem(storageKey, nextToken);
      }
      setSessionToken(nextToken);
      setPassword("");
      notify.success("Signed in to Store Staff Check-In.");
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    const cleaned = mobile.trim();
    if (cleaned.replace(/\D/g, "").length < 10) {
      setAuthError("Enter a valid 10-digit registered mobile number.");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/otp/request`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleaned, identifier: cleaned }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Could not send SMS verification code.");
        return;
      }
      setMaskedMobile(body?.data?.masked_phone || body?.data?.masked_identifier || cleaned);
      setDevOtpHint(body?.data?.dev_otp || null);
      setOtpStep("verify");
      notify.success("6-digit SMS OTP sent.");
    } catch {
      setAuthError("Network error while requesting OTP.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    const cleaned = mobile.trim();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/otp/verify`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleaned, identifier: cleaned, otp: otpCode.trim() }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAuthError(body?.error?.message || body?.message || "Invalid or expired OTP code.");
        return;
      }
      const nextToken = String(body?.data?.token || "");
      if (!nextToken) {
        setAuthError("Verification succeeded without a session token.");
        return;
      }
      if (typeof window !== "undefined" && storageKey) {
        window.sessionStorage.setItem(storageKey, nextToken);
      }
      setSessionToken(nextToken);
      setOtpCode("");
      notify.success("Verified! Welcome to Store Staff Check-In.");
    } catch {
      setAuthError("Network error while verifying OTP.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut() {
    if (sessionToken && qrToken) {
      await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/logout`, {
        method: "POST",
        headers: { Accept: "application/json", "X-Staff-Qr-Token": sessionToken },
      }).catch(() => null);
    }
    if (typeof window !== "undefined" && storageKey) {
      window.sessionStorage.removeItem(storageKey);
    }
    setSessionToken("");
    setDashboard(null);
    setOtpStep("request");
    setOtpCode("");
    setDevOtpHint(null);
    notify.info("Signed out cleanly.");
  }

  async function handlePunch(action: "in" | "out") {
    if (!sessionToken || !qrToken) return;
    setPunchBusy(true);
    try {
      const geo = await getOptionalGeo();
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/attendance/${action}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Staff-Qr-Token": sessionToken,
        },
        body: JSON.stringify({
          notes: punchNote.trim() || null,
          ...geo,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || `Could not clock ${action}.`);
        if (res.status === 423) {
          await loadDashboard(sessionToken);
        }
        return;
      }
      setPunchNote("");
      notify.success(action === "in" ? "Clocked in via Store QR!" : "Clocked out successfully. Great shift!");
      await loadDashboard(sessionToken);
    } catch {
      notify.error("Network error while recording attendance.");
    } finally {
      setPunchBusy(false);
    }
  }

  async function handleEarlyClockOutOverride(e: FormEvent) {
    e.preventDefault();
    if (!sessionToken || !qrToken) return;
    setOverrideError(null);
    const cleanPin = overridePin.trim();
    const cleanReason = overrideReason.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setOverrideError("Enter a valid 4-digit Manager PIN.");
      return;
    }
    if (cleanReason.length < 3) {
      setOverrideError("Please enter a brief reason for early clock-out.");
      return;
    }

    setOverrideBusy(true);
    try {
      const geo = await getOptionalGeo();
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/attendance/out`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Staff-Qr-Token": sessionToken,
        },
        body: JSON.stringify({
          manager_pin: cleanPin,
          override_reason: cleanReason,
          notes: punchNote.trim() || null,
          ...geo,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = body?.error?.message || body?.message || "Invalid Manager PIN or early clock-out rejected.";
        setOverrideError(msg);
        notify.error(msg);
        return;
      }
      setOverrideModalOpen(false);
      setOverridePin("");
      setOverrideReason("");
      setOverrideError(null);
      setPunchNote("");
      notify.success("Early clock-out approved with Manager PIN.");
      await loadDashboard(sessionToken);
    } catch {
      setOverrideError("Network error while recording early clock-out.");
    } finally {
      setOverrideBusy(false);
    }
  }

  async function handleApplyLeave(e: FormEvent) {
    e.preventDefault();
    if (!leaveTypeId) {
      notify.error("Please select a leave type.");
      return;
    }
    if (!leaveStart || !leaveEnd) {
      notify.error("Please pick start and end dates.");
      return;
    }
    setLeaveBusy(true);
    try {
      const res = await fetch(`/api/v1/staff-qr/${encodeURIComponent(qrToken)}/leave-requests`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Staff-Qr-Token": sessionToken,
        },
        body: JSON.stringify({
          leave_type_id: leaveTypeId,
          start_date: leaveStart,
          end_date: leaveHalfDay ? leaveStart : leaveEnd,
          is_half_day: leaveHalfDay,
          reason: leaveReason.trim() || null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || "Could not submit leave request.");
        return;
      }
      setLeaveReason("");
      setLeaveHalfDay(false);
      notify.success("Leave request sent to your manager for approval.");
      await loadDashboard(sessionToken);
    } catch {
      notify.error("Network error submitting leave request.");
    } finally {
      setLeaveBusy(false);
    }
  }

  async function handleCancelLeave(leaveId: string) {
    setCancellingLeaveId(leaveId);
    try {
      const res = await fetch(
        `/api/v1/staff-qr/${encodeURIComponent(qrToken)}/leave-requests/${encodeURIComponent(leaveId)}/cancel`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "X-Staff-Qr-Token": sessionToken,
          },
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message || "Could not cancel leave request.");
        return;
      }
      notify.success("Leave request cancelled.");
      await loadDashboard(sessionToken);
    } catch {
      notify.error("Network error cancelling leave request.");
    } finally {
      setCancellingLeaveId(null);
    }
  }

  async function handleOpenPayslip(pay: any) {
    setLoadingPayslipId(pay.id);
    try {
      const res = await fetch(
        `/api/v1/staff-qr/${encodeURIComponent(qrToken)}/payrolls/${encodeURIComponent(pay.id)}`,
        {
          headers: {
            Accept: "application/json",
            "X-Staff-Qr-Token": sessionToken,
          },
        },
      );
      const body = await res.json().catch(() => null);
      if (res.ok && body?.data) {
        setActivePayslip(body.data);
      } else {
        setActivePayslip(pay);
      }
    } catch {
      setActivePayslip(pay);
    } finally {
      setLoadingPayslipId(null);
    }
  }

  // Derived data (aligned strictly with StaffQrController::hub response)
  const staff = dashboard?.staff ?? dashboard?.employee;
  const shift = dashboard?.shift;
  const hubStore = dashboard?.store;
  const attendanceObj = dashboard?.attendance && !Array.isArray(dashboard.attendance) ? dashboard.attendance : null;
  const attendanceLogs: any[] = useMemo(() => {
    if (Array.isArray(attendanceObj?.recent_logs)) return attendanceObj.recent_logs;
    if (Array.isArray(dashboard?.attendance)) return dashboard.attendance;
    return [];
  }, [attendanceObj, dashboard]);

  const leaveBalances: any[] = useMemo(() => {
    if (Array.isArray(dashboard?.leaves?.leave_types)) return dashboard.leaves.leave_types;
    if (Array.isArray(dashboard?.leave_balances)) return dashboard.leave_balances;
    return [];
  }, [dashboard]);

  const leaveRequests: any[] = useMemo(() => {
    if (Array.isArray(dashboard?.leaves?.requests)) return dashboard.leaves.requests;
    if (Array.isArray(dashboard?.leave_requests)) return dashboard.leave_requests;
    return [];
  }, [dashboard]);

  const payrolls: any[] = useMemo(
    () => (Array.isArray(dashboard?.payrolls) ? dashboard.payrolls : []),
    [dashboard],
  );
  const contracts: any[] = useMemo(
    () => (Array.isArray(dashboard?.contracts) ? dashboard.contracts : []),
    [dashboard],
  );

  const openPunch = useMemo(() => {
    if (attendanceObj?.open_punch) return attendanceObj.open_punch;
    if (dashboard?.open_punch) return dashboard.open_punch;
    return attendanceLogs.find((a) => a.punched_in_at && !a.punched_out_at) ?? null;
  }, [attendanceObj, dashboard, attendanceLogs]);

  const monthSummary = useMemo(() => {
    const serverSummary = attendanceObj?.month_summary;
    if (serverSummary) {
      let mins = Number(serverSummary.total_worked_minutes ?? 0);
      if (openPunch?.punched_in_at) {
        const startMs = new Date(openPunch.punched_in_at).getTime();
        if (!Number.isNaN(startMs) && nowTick.getTime() > startMs) {
          mins += Math.floor((nowTick.getTime() - startMs) / 60000);
        }
      }
      return {
        present: Number(serverSummary.present_days ?? 0),
        late: Number(serverSummary.late_days ?? 0),
        hours: (mins / 60).toFixed(1),
      };
    }
    const ym = `${nowTick.getFullYear()}-${String(nowTick.getMonth() + 1).padStart(2, "0")}`;
    let present = 0;
    let late = 0;
    let totalMs = 0;
    for (const row of attendanceLogs) {
      const wd = String(row.work_date || row.punched_in_at || "");
      if (!wd.startsWith(ym)) continue;
      const st = String(row.status || "").toLowerCase();
      if (st === "present" || st === "half_day") present += 1;
      if (st === "late") {
        present += 1;
        late += 1;
      }
      if (row.punched_in_at) {
        const start = new Date(row.punched_in_at).getTime();
        const end = row.punched_out_at ? new Date(row.punched_out_at).getTime() : nowTick.getTime();
        if (!Number.isNaN(start) && !Number.isNaN(end) && end > start) {
          totalMs += end - start;
        }
      }
    }
    return {
      present,
      late,
      hours: (totalMs / 3600000).toFixed(1),
    };
  }, [attendanceObj, attendanceLogs, openPunch, nowTick]);

  const recentAttendance = useMemo(() => attendanceLogs.slice(0, 14), [attendanceLogs]);

  const runningDuration = useMemo(() => {
    if (!openPunch?.punched_in_at) return null;
    const startDate = parseServerDate(openPunch.punched_in_at);
    if (!startDate) return null;
    return formatDuration(nowTick.getTime() - startDate.getTime());
  }, [openPunch, nowTick]);

  const clockoutLockRaw = dashboard?.clockout_lock ?? attendanceObj?.clockout_lock ?? null;

  const liveClockoutLock = useMemo(() => {
    if (!openPunch || !clockoutLockRaw) {
      return {
        locked: false,
        remainingSeconds: 0,
        lockedUntilLocal: null as string | null,
        expectedShiftMinutes: 0,
        elapsedMinutes: 0,
        progressPct: 0,
        reason: null as string | null,
      };
    }

    const startDate = parseServerDate(openPunch.punched_in_at);
    const liveElapsedMinutes = startDate
      ? Math.max(0, Math.floor((nowTick.getTime() - startDate.getTime()) / 60000))
      : Number(clockoutLockRaw.elapsed_minutes ?? 0);

    const expectedShiftMinutes = Math.max(0, Number(clockoutLockRaw.expected_shift_minutes ?? 0));

    let remainingSeconds = 0;
    if (clockoutLockRaw.locked) {
      const lockUntilDate = parseServerDate(clockoutLockRaw.locked_until);
      if (lockUntilDate) {
        remainingSeconds = Math.max(0, Math.ceil((lockUntilDate.getTime() - nowTick.getTime()) / 1000));
      } else {
        const elapsedSinceFetch = Math.max(0, Math.floor((nowTick.getTime() - dashboardLoadedAt) / 1000));
        remainingSeconds = Math.max(0, Number(clockoutLockRaw.remaining_seconds ?? 0) - elapsedSinceFetch);
      }
    }

    const locked = Boolean(clockoutLockRaw.locked && remainingSeconds > 0);
    const lockedUntilLocal =
      clockoutLockRaw.locked_until_local ||
      (clockoutLockRaw.locked_until ? formatTimeIST(clockoutLockRaw.locked_until, { showTzSuffix: true }) : null);

    const progressPct =
      expectedShiftMinutes > 0
        ? Math.min(100, Math.max(0, Math.round((liveElapsedMinutes / expectedShiftMinutes) * 100)))
        : locked
          ? 15
          : 100;

    return {
      locked,
      remainingSeconds,
      lockedUntilLocal,
      expectedShiftMinutes,
      elapsedMinutes: liveElapsedMinutes,
      progressPct,
      reason: typeof clockoutLockRaw.reason === "string" ? clockoutLockRaw.reason : null,
    };
  }, [openPunch, clockoutLockRaw, nowTick, dashboardLoadedAt]);

  const liveClockStr = useMemo(
    () =>
      nowTick.toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }),
    [nowTick],
  );

  const liveDateStr = useMemo(
    () =>
      nowTick.toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        weekday: "long",
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    [nowTick],
  );

  // Loading QR info
  if (!hydrated || qrLoading) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg p-4">
        <div className="flex flex-col items-center gap-3 text-sm font-medium text-muted">
          <div className="grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent">
            <RefreshCw size={20} className="animate-spin" />
          </div>
          <span>Verifying Store Staff QR...</span>
        </div>
      </main>
    );
  }

  // Invalid / Expired / Disabled QR Gate
  if (qrBlockedMsg || !qrInfo) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg p-4">
        <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-8 text-center shadow-xl space-y-5">
          <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
            <ShieldAlert size={30} />
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
              QR Security Gate
            </span>
            <h1 className="text-xl font-semibold text-ink">Invalid or Expired Store QR</h1>
            <p className="text-[13.5px] leading-relaxed text-muted">
              {qrBlockedMsg || "Scan the active Staff QR displayed at your store."}
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-bg/70 p-4 text-left text-xs text-muted space-y-1.5">
            <div className="font-semibold text-ink">What to do next:</div>
            <p>1. Walk to your store&apos;s staff check-in standee or counter poster.</p>
            <p>2. Scan the latest QR code with your phone camera.</p>
            <p>3. Ask your store manager if the branch QR was recently rotated or paused.</p>
          </div>
        </div>
      </main>
    );
  }

  const monogram = (qrInfo.store_name || "SX").slice(0, 2).toUpperCase();

  // Unauthenticated State: Branch-Gated Staff Login Card
  if (!sessionToken || !dashboard) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-8">
        <div className="w-full max-w-md space-y-4">
          {/* Verified Store Header Pill */}
          <div className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/35">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck size={15} />
              Verified Store QR
            </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-800 dark:text-emerald-200">
              {liveClockStr}
            </span>
          </div>

          <div className="rounded-3xl border border-line bg-surface p-7 shadow-xl space-y-6">
            {/* Store Identity */}
            <div className="flex items-center gap-3.5">
              {qrInfo.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrInfo.logo_url}
                  alt={qrInfo.store_name}
                  className="size-12 shrink-0 rounded-2xl border border-line object-contain bg-surface p-1"
                />
              ) : (
                <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink font-bold text-base shadow-xs">
                  {monogram}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-accent">
                  Staff Check-In &amp; Self-Service
                </div>
                <h1 className="truncate text-[18px] font-semibold text-ink">{qrInfo.store_name}</h1>
                <p className="text-[12px] text-muted truncate">
                  {liveDateStr}
                  {qrInfo.address ? ` · ${qrInfo.address}` : ""}
                </p>
              </div>
            </div>

            {sessionToken && dashLoading ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-sm text-muted">
                <RefreshCw size={20} className="animate-spin text-accent" />
                <span>Opening your Staff Check-In Hub...</span>
              </div>
            ) : (
              <>
                {/* Segmented Switcher: Email & Password | Mobile + OTP */}
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-bg p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod("password");
                      setAuthError(null);
                    }}
                    className={`rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                      loginMethod === "password"
                        ? "bg-surface text-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Email &amp; Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMethod("otp");
                      setAuthError(null);
                    }}
                    className={`rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                      loginMethod === "otp"
                        ? "bg-surface text-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    Mobile + OTP
                  </button>
                </div>

                {authError ? (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                    <span>{authError}</span>
                  </div>
                ) : null}

                {loginMethod === "password" ? (
                  <form onSubmit={handlePasswordLogin} className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Work Email *</label>
                      <div className="relative">
                        <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (authError) setAuthError(null);
                          }}
                          placeholder="staff@yourstore.com"
                          className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3.5 text-sm text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Password *</label>
                      <div className="relative">
                        <KeyRound size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                        <input
                          type={showPwd ? "text" : "password"}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (authError) setAuthError(null);
                          }}
                          placeholder="Enter your staff password"
                          className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-10 text-sm text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPwd((v) => !v)}
                          aria-label={showPwd ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                        >
                          {showPwd ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={authBusy}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn px-4 text-sm font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      {authBusy ? <RefreshCw size={15} className="animate-spin" /> : <ArrowRight size={15} />}
                      <span>{authBusy ? "Signing In..." : "Sign In to Check-In Hub"}</span>
                    </button>
                  </form>
                ) : otpStep === "request" ? (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">
                        Registered Mobile Number *
                      </label>
                      <div className="relative">
                        <Phone size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                        <input
                          type="tel"
                          inputMode="tel"
                          required
                          value={mobile}
                          onChange={(e) => {
                            setMobile(e.target.value);
                            if (authError) setAuthError(null);
                          }}
                          placeholder="9876543210"
                          className="h-11 w-full rounded-xl border border-line bg-bg/60 pl-10 pr-3.5 text-sm text-ink outline-none transition focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/15"
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] text-muted">
                        We&apos;ll send a 6-digit SMS OTP to your registered staff mobile number.
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={authBusy}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn px-4 text-sm font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      {authBusy ? <RefreshCw size={15} className="animate-spin" /> : <ArrowRight size={15} />}
                      <span>{authBusy ? "Sending OTP..." : "Send 6-Digit SMS OTP"}</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <CheckCircle2 size={14} className="text-emerald-600" />
                        OTP sent to {maskedMobile}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpStep("request");
                          setOtpCode("");
                          setAuthError(null);
                        }}
                        className="font-semibold underline cursor-pointer"
                      >
                        Change
                      </button>
                    </div>

                    {devOtpHint ? (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                        Dev OTP: <strong className="font-mono tracking-widest">{devOtpHint}</strong>
                      </div>
                    ) : null}

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">
                        Enter 6-Digit OTP *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="000000"
                        className="h-11 w-full rounded-xl border border-line bg-bg/60 px-4 text-center font-mono text-lg tracking-[0.3em] text-ink outline-none focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={authBusy || otpCode.length < 6}
                      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent-btn px-4 text-sm font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      {authBusy ? <RefreshCw size={15} className="animate-spin" /> : <ArrowRight size={15} />}
                      <span>{authBusy ? "Verifying..." : "Verify & Sign In"}</span>
                    </button>
                  </form>
                )}
              </>
            )}
          </div>

          <p className="text-center text-[11.5px] text-muted">
            Store-gated session · Automatically cleared when you close this browser tab.
          </p>
        </div>
      </main>
    );
  }

  // Authenticated State: Mobile-First Staff Action Hub
  const fullName = staff?.name || staff?.full_name || "Staff Member";
  const initials =
    fullName
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((s: string) => s[0]?.toUpperCase() || "")
      .join("") || "ST";
  const activeContract = contracts.find((c) => c.status === "active") ?? contracts[0] ?? null;
  const displayStoreName = hubStore?.name || qrInfo.store_name;

  return (
    <main className="min-h-screen bg-bg pb-12">
      {/* Top Store & Staff Identity Banner */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink font-bold text-sm shadow-xs">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[15.5px] font-semibold text-ink">{fullName}</h1>
                <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                  <QrCode size={10} /> {displayStoreName}
                </span>
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
                <span className="capitalize">{staff?.designation || staff?.role_name || "Store Team"}</span>
                {staff?.department ? (
                  <>
                    <span>·</span>
                    <span>{staff.department}</span>
                  </>
                ) : null}
                {shift ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.2 font-mono text-[10.5px] font-semibold text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300">
                    <Clock size={10} />
                    {shift.start_time} – {shift.end_time}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden sm:block text-right">
              <div className="font-mono text-sm font-bold tabular-nums text-ink">{liveClockStr}</div>
              <div className="text-[10.5px] text-muted">{liveDateStr}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
            >
              <LogOut size={13} />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl space-y-5 px-4 pt-5">
        {/* 3 Prominent Action Tiles / Switcher */}
        <section aria-label="Staff Self-Service Actions" className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {(
            [
              {
                id: "attendance" as const,
                label: "Mark Attendance",
                sub: openPunch ? "Clocked In" : "Clock In / Out",
                icon: Clock,
                badge: openPunch ? "LIVE" : undefined,
              },
              {
                id: "leave" as const,
                label: "Leave Request",
                sub: `${leaveRequests.filter((l) => l.status === "pending").length} pending`,
                icon: CalendarDays,
              },
              {
                id: "details" as const,
                label: "My Details & Payslips",
                sub: `${payrolls.length} payslips`,
                icon: User,
              },
            ] as const
          ).map((tile) => {
            const Icon = tile.icon;
            const active = activeTab === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => setActiveTab(tile.id)}
                className={`relative flex flex-col items-start gap-2 rounded-2xl border p-3.5 sm:p-4 text-left transition cursor-pointer ${
                  active
                    ? "border-accent bg-accent text-accent-ink shadow-md"
                    : "border-line bg-surface text-ink hover:border-accent/40 hover:bg-surface-muted/40 shadow-2xs"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <div
                    className={`grid size-9 place-items-center rounded-xl ${
                      active ? "bg-white/18 text-accent-ink" : "bg-accent-soft text-accent"
                    }`}
                  >
                    <Icon size={18} />
                  </div>
                  {"badge" in tile && tile.badge ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        active
                          ? "bg-emerald-400 text-slate-950"
                          : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      }`}
                    >
                      {tile.badge}
                    </span>
                  ) : null}
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] sm:text-[13.5px] font-semibold leading-tight">
                    {tile.label}
                  </div>
                  <div
                    className={`mt-0.5 text-[11px] truncate ${
                      active ? "text-accent-ink/80" : "text-muted"
                    }`}
                  >
                    {tile.sub}
                  </div>
                </div>
              </button>
            );
          })}
        </section>

        {/* TAB 1: MARK ATTENDANCE */}
        {activeTab === "attendance" ? (
          <div className="space-y-4">
            {/* Hero Punch Status Card */}
            <div className="rounded-3xl border border-line bg-surface p-6 shadow-xs space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[11px] font-semibold ${
                      openPunch
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "border-line bg-bg text-muted"
                    }`}
                  >
                    <span
                      className={`size-2 rounded-full ${
                        openPunch ? "bg-emerald-500 animate-pulse" : "bg-muted"
                      }`}
                    />
                    {openPunch
                      ? `Clocked In since ${formatTimeShort(openPunch.punched_in_at)}`
                      : "Not Clocked In Yet"}
                  </span>
                  <h2 className="text-xl font-semibold text-ink">
                    {openPunch ? "Active Shift in Progress" : "Ready to Start Your Shift?"}
                  </h2>
                  <p className="text-xs text-muted">
                    Branch: <strong className="text-ink">{qrInfo.store_name}</strong> · Source:{" "}
                    <strong className="text-ink">Store QR</strong>
                  </p>
                </div>

                <div className="rounded-2xl border border-line bg-bg px-4 py-2.5 text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
                    {openPunch ? "Running Duration" : "Current Store Time"}
                  </div>
                  <div className="mt-0.5 font-mono text-xl font-bold tabular-nums text-ink">
                    {openPunch && runningDuration ? runningDuration : liveClockStr}
                  </div>
                </div>
              </div>

              {/* Optional note + tactile button */}
              <div className="space-y-3">
                <input
                  type="text"
                  maxLength={200}
                  value={punchNote}
                  onChange={(e) => setPunchNote(e.target.value)}
                  placeholder={
                    openPunch
                      ? "Optional shift handover or clock-out note..."
                      : "Optional check-in note (e.g. Opening counter shift)..."
                  }
                  className="h-10 w-full rounded-xl border border-line bg-bg/60 px-3.5 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                />

                {!openPunch ? (
                  <button
                    type="button"
                    disabled={punchBusy}
                    onClick={() => void handlePunch("in")}
                    className="flex h-13 w-full items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 text-[15px] font-semibold text-white shadow-md transition hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                  >
                    {punchBusy ? <RefreshCw size={18} className="animate-spin" /> : <LogIn size={18} />}
                    <span>{punchBusy ? "Recording Clock-In..." : "Clock In Now"}</span>
                  </button>
                ) : liveClockoutLock.locked ? (
                  <div className="space-y-3">
                    {/* Shift Progress & Lock Card */}
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/75 p-4 dark:border-amber-800/60 dark:bg-amber-950/35 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-200">
                            <Lock size={15} />
                          </span>
                          <div>
                            <p className="text-xs font-bold text-amber-900 dark:text-amber-100">
                              Shift in progress &middot; Self clock-out unlocks at{" "}
                              {liveClockoutLock.lockedUntilLocal || "shift end"} (
                              {formatCountdownCompact(liveClockoutLock.remainingSeconds)} remaining)
                            </p>
                            {liveClockoutLock.reason ? (
                              <p className="mt-0.5 text-[11px] text-amber-800/85 dark:text-amber-300/85">
                                {liveClockoutLock.reason}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-200">
                          {liveClockoutLock.progressPct}%
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-900/50">
                          <div
                            className="h-full rounded-full bg-amber-600 transition-all duration-500 dark:bg-amber-400"
                            style={{ width: `${Math.max(4, liveClockoutLock.progressPct)}%` }}
                          />
                        </div>
                        {liveClockoutLock.expectedShiftMinutes > 0 ? (
                          <div className="flex items-center justify-between text-[10.5px] font-medium text-amber-800/80 dark:text-amber-300/80">
                            <span>Elapsed: {formatMinutesLabel(liveClockoutLock.elapsedMinutes)}</span>
                            <span>Shift target: {formatMinutesLabel(liveClockoutLock.expectedShiftMinutes)}</span>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled
                      className="flex h-13 w-full items-center justify-center gap-2.5 rounded-2xl border border-line bg-surface-muted text-[14.5px] font-semibold text-muted cursor-not-allowed"
                    >
                      <Lock size={17} />
                      <span>
                        Clock Out Now &middot; Unlocks in {formatCountdownCompact(liveClockoutLock.remainingSeconds)}
                      </span>
                    </button>

                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setOverridePin("");
                          setOverrideReason("");
                          setOverrideError(null);
                          setOverrideModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink cursor-pointer"
                      >
                        <KeyRound size={13} />
                        Emergency Early Clock-Out (Manager PIN)
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={punchBusy}
                    onClick={() => void handlePunch("out")}
                    className="flex h-13 w-full items-center justify-center gap-2.5 rounded-2xl bg-rose-600 text-[15px] font-semibold text-white shadow-md transition hover:bg-rose-700 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                  >
                    {punchBusy ? <RefreshCw size={18} className="animate-spin" /> : <LogOut size={18} />}
                    <span>{punchBusy ? "Recording Clock-Out..." : "Clock Out Now"}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Monthly Summary Strip */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl border border-line bg-surface p-4 text-center shadow-2xs">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Present (Month)</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-600">{monthSummary.present}</div>
                <div className="text-[11px] text-muted">days</div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 text-center shadow-2xs">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Late Arrivals</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-amber-600">{monthSummary.late}</div>
                <div className="text-[11px] text-muted">days</div>
              </div>
              <div className="rounded-2xl border border-line bg-surface p-4 text-center shadow-2xs">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Hours Worked</div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-accent">{monthSummary.hours}</div>
                <div className="text-[11px] text-muted">hrs this month</div>
              </div>
            </div>

            {/* Recent 14-Day Attendance Timeline */}
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                <h3 className="text-[14px] font-semibold text-ink">Recent 14-Day Attendance Timeline</h3>
                <button
                  type="button"
                  onClick={() => void loadDashboard(sessionToken)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline cursor-pointer"
                >
                  <RefreshCw size={12} className={dashLoading ? "animate-spin" : ""} /> Refresh
                </button>
              </div>
              {recentAttendance.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-muted">
                  No attendance punches recorded yet. Tap &ldquo;Clock In Now&rdquo; above to log your shift.
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {recentAttendance.map((row) => {
                    const isQr = String(row.source || "").toLowerCase().includes("qr");
                    return (
                      <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                        <div>
                          <div className="text-[13px] font-semibold text-ink">
                            {formatDatePretty(row.work_date || String(row.punched_in_at || "").slice(0, 10))}
                          </div>
                          <div className="mt-0.5 font-mono text-[11.5px] text-muted">
                            In: <span className="text-ink font-medium">{formatTimeShort(row.punched_in_at)}</span>
                            <span className="mx-1.5">→</span>
                            Out:{" "}
                            <span className={row.punched_out_at ? "text-ink font-medium" : "text-emerald-600 font-semibold"}>
                              {row.punched_out_at ? formatTimeShort(row.punched_out_at) : "Active"}
                            </span>
                          </div>
                          {row.notes ? (
                            <div className="mt-0.5 text-[11px] text-muted">{row.notes}</div>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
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
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${statusPillClass(
                              row.status || "present",
                            )}`}
                          >
                            {String(row.status || "present").replaceAll("_", " ")}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* TAB 2: LEAVE REQUEST */}
        {activeTab === "leave" ? (
          <div className="space-y-4">
            {/* Horizontal Leave Balance Chips */}
            {leaveBalances.length > 0 ? (
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {leaveBalances.map((lb) => (
                  <div
                    key={lb.id}
                    className="min-w-[155px] shrink-0 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink truncate">{lb.name}</span>
                      <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent">
                        {lb.code || "LV"}
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="text-xl font-bold tabular-nums text-ink">{lb.remaining_days}</span>
                      <span className="text-[11px] text-muted">/ {lb.days_per_year} days left</span>
                    </div>
                    <div className="mt-1 text-[10.5px] text-muted">
                      {lb.is_paid ? "Paid Allowance" : "Unpaid (LOP)"}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Apply for Leave Card */}
            <form onSubmit={handleApplyLeave} className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2.5 border-b border-line pb-3">
                <div className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Calendar size={16} />
                </div>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-ink">Apply for Leave</h2>
                  <p className="text-[11.5px] text-muted">Submitted requests appear immediately in HRM Leave Requests.</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-1">
                  <label className="mb-1.5 block text-xs font-semibold text-ink">Leave Type *</label>
                  <select
                    required
                    value={leaveTypeId}
                    onChange={(e) => setLeaveTypeId(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent cursor-pointer"
                  >
                    <option value="">Select leave type</option>
                    {leaveBalances.map((lb) => (
                      <option key={lb.id} value={lb.id}>
                        {lb.name} ({lb.remaining_days}d left)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink">Start Date *</label>
                  <DatePicker
                    value={leaveStart}
                    onChange={(v) => {
                      setLeaveStart(v);
                      if (v && leaveEnd && v > leaveEnd) setLeaveEnd(v);
                    }}
                    placeholder="Start date"
                    allowClear={false}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink">End Date *</label>
                  <DatePicker
                    value={leaveHalfDay ? leaveStart : leaveEnd}
                    onChange={(v) => setLeaveEnd(v)}
                    placeholder="End date"
                    allowClear={false}
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={leaveHalfDay}
                  onChange={(e) => {
                    setLeaveHalfDay(e.target.checked);
                    if (e.target.checked) setLeaveEnd(leaveStart);
                  }}
                  className="size-4 accent-accent cursor-pointer"
                />
                <span>Half-Day Leave (0.5 day)</span>
              </label>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">Reason</label>
                <textarea
                  rows={2}
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Optional reason or handover details for your store manager..."
                  className="w-full rounded-xl border border-line bg-bg/50 p-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={leaveBusy}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent-btn px-5 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {leaveBusy ? <RefreshCw size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  <span>{leaveBusy ? "Submitting..." : "Submit Leave Request"}</span>
                </button>
              </div>
            </form>

            {/* My Leave Requests List */}
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="border-b border-line px-5 py-3.5">
                <h3 className="text-[14px] font-semibold text-ink">My Leave Requests</h3>
              </div>
              {leaveRequests.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-muted">
                  No leave requests submitted yet.
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {leaveRequests.map((lr) => (
                    <div key={lr.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-semibold text-ink">{lr.leave_type_name}</span>
                          <span className="font-mono text-[11.5px] text-muted">
                            {formatDatePretty(lr.start_date)}
                            {lr.end_date && lr.end_date !== lr.start_date ? ` → ${formatDatePretty(lr.end_date)}` : ""}
                            {" "}({lr.total_days}d)
                          </span>
                        </div>
                        {lr.reason ? <p className="mt-0.5 text-xs text-muted">{lr.reason}</p> : null}
                        {lr.review_note ? (
                          <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                            Manager note: {lr.review_note}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${statusPillClass(
                            lr.status,
                          )}`}
                        >
                          {lr.status}
                        </span>
                        {lr.status === "pending" ? (
                          <button
                            type="button"
                            disabled={cancellingLeaveId === lr.id}
                            onClick={() => void handleCancelLeave(lr.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <XCircle size={12} />
                            {cancellingLeaveId === lr.id ? "..." : "Cancel"}
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* TAB 3: MY DETAILS & PAYSLIPS */}
        {activeTab === "details" ? (
          <div className="space-y-4">
            {/* Employment Profile Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2.5 border-b border-line pb-3">
                <div className="grid size-8 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Briefcase size={16} />
                </div>
                <div>
                  <h2 className="text-[14.5px] font-semibold text-ink">Employment Profile</h2>
                  <p className="text-[11.5px] text-muted">Synced from your store&apos;s HRM employee directory.</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 text-xs">
                {[
                  { label: "Employee Code", value: staff?.employee_code || "—", mono: true },
                  { label: "Work Email", value: staff?.email || "—" },
                  { label: "Mobile Number", value: staff?.phone || "—", mono: true },
                  { label: "Role", value: staff?.role_name || "—", cap: true },
                  { label: "Department", value: staff?.department || "Unassigned" },
                  { label: "Designation", value: staff?.designation || "—" },
                  { label: "Assigned Branch", value: staff?.branch_name || displayStoreName || "All Branches" },
                  {
                    label: "Shift Schedule",
                    value: shift ? `${shift.name} (${shift.start_time}–${shift.end_time})` : "Standard Shift",
                  },
                  { label: "Joining Date", value: formatDatePretty(staff?.joining_date) },
                  {
                    label: "Employment Type",
                    value: String(staff?.employment_type || "full_time").replaceAll("_", " "),
                    cap: true,
                  },
                ].map((item) => (
                  <div key={item.label} className="rounded-xl border border-line bg-bg/50 p-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted">{item.label}</div>
                    <div
                      className={`mt-1 font-semibold text-ink truncate ${item.mono ? "font-mono" : ""} ${
                        item.cap ? "capitalize" : ""
                      }`}
                      title={item.value}
                    >
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Active Employment Contract Summary Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="grid size-8 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-300">
                    <FileText size={16} />
                  </div>
                  <h3 className="text-[14.5px] font-semibold text-ink">Active Employment Contract</h3>
                </div>
                {activeContract ? (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${statusPillClass(
                      activeContract.status || "active",
                    )}`}
                  >
                    {activeContract.status || "active"}
                  </span>
                ) : null}
              </div>

              {!activeContract ? (
                <p className="text-xs text-muted py-2">No employment contract on file yet.</p>
              ) : (
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-ink">{activeContract.title}</div>
                      <div className="font-mono text-[11.5px] text-accent">{activeContract.contract_number}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10.5px] uppercase tracking-wider text-muted">Monthly Compensation</div>
                      <div className="font-mono text-base font-bold text-ink">
                        {formatInr(activeContract.compensation_paise)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11.5px] text-muted">
                    <span className="capitalize">
                      Type: <strong className="text-ink">{String(activeContract.contract_type || "").replaceAll("_", " ")}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Duration:{" "}
                      <strong className="font-mono text-ink">
                        {formatDatePretty(activeContract.start_date)} →{" "}
                        {activeContract.end_date ? formatDatePretty(activeContract.end_date) : "Ongoing"}
                      </strong>
                    </span>
                  </div>
                  {activeContract.terms ? (
                    <div className="rounded-xl border border-line bg-bg/60 p-3 text-[11.5px] text-muted">
                      {activeContract.terms}
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {/* My Payslips List */}
            <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="flex items-center gap-2.5 border-b border-line px-5 py-3.5">
                <Wallet size={16} className="text-accent" />
                <h3 className="text-[14.5px] font-semibold text-ink">My Payslips</h3>
              </div>

              {payrolls.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-muted">
                  No monthly payslips generated yet.
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {payrolls.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                      <div>
                        <div className="font-mono text-[13.5px] font-semibold text-ink">{p.pay_month}</div>
                        <div className="text-[11.5px] text-muted">
                          {p.present_days}/{p.working_days} working days · Net Take-Home:{" "}
                          <strong className="font-mono text-ink">{formatInr(p.net_pay_paise)}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${statusPillClass(
                            p.status,
                          )}`}
                        >
                          {p.status}
                        </span>
                        <button
                          type="button"
                          disabled={loadingPayslipId === p.id}
                          onClick={() => void handleOpenPayslip(p)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                        >
                          <Printer size={13} className="text-accent" />
                          {loadingPayslipId === p.id ? "Loading..." : "View / Print"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* Branch Footer */}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Building2 size={12} /> {displayStoreName}
          </span>
          {hubStore?.address || qrInfo.address ? (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} /> {hubStore?.address || qrInfo.address}
              </span>
            </>
          ) : null}
        </div>
      </div>

      {/* Printable Payslip Modal */}
      {activePayslip ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3.5">
              <div>
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-accent">
                  Salary Payslip · {activePayslip.pay_month}
                </div>
                <h3 className="mt-0.5 text-base font-semibold text-ink">{fullName}</h3>
                <p className="text-xs text-muted">
                  {staff?.employee_code} · {displayStoreName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivePayslip(null)}
                aria-label="Close payslip"
                className="grid size-8 place-items-center rounded-full bg-surface-muted text-muted hover:text-ink cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1">
                <span className="text-muted">Attendance</span>
                <span className="font-mono font-semibold text-ink">
                  {activePayslip.present_days}/{activePayslip.working_days} days
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">Base Salary</span>
                <span className="font-mono font-semibold text-ink">
                  {formatInr(activePayslip.base_salary_paise)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">Allowances</span>
                <span className="font-mono font-semibold text-emerald-600">
                  +{formatInr(activePayslip.allowances_paise)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">Bonus</span>
                <span className="font-mono font-semibold text-emerald-600">
                  +{formatInr(activePayslip.bonus_paise)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">
                  Unpaid Leave Deduction ({activePayslip.unpaid_leave_days ?? 0}d)
                </span>
                <span className="font-mono font-semibold text-rose-600">
                  -{formatInr(activePayslip.unpaid_leave_deduction_paise)}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">Other Deductions</span>
                <span className="font-mono font-semibold text-rose-600">
                  -{formatInr(activePayslip.deductions_paise)}
                </span>
              </div>
              <div className="flex justify-between border-t border-line pt-3 text-sm font-bold text-ink">
                <span>Net Take-Home Pay</span>
                <span className="font-mono tabular-nums">{formatInr(activePayslip.net_pay_paise)}</span>
              </div>
              {activePayslip.payment_reference ? (
                <div className="rounded-xl border border-line bg-bg px-3 py-2 text-[11px] text-muted">
                  Paid via <strong className="uppercase text-ink">{activePayslip.payment_method || "Transfer"}</strong> · Ref:{" "}
                  <code className="font-mono text-ink">{activePayslip.payment_reference}</code>
                </div>
              ) : null}
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setActivePayslip(null)}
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

      {/* Emergency Early Clock-Out (Manager PIN) Modal */}
      {overrideModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!overrideBusy) setOverrideModalOpen(false);
          }}
        >
          <form
            onSubmit={handleEarlyClockOutOverride}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between border-b border-line pb-3">
              <div className="flex items-start gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300">
                  <KeyRound size={16} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-ink">Emergency Early Clock-Out</h3>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Ask your store manager to authorize early clock-out with their 4-digit PIN.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={overrideBusy}
                onClick={() => setOverrideModalOpen(false)}
                aria-label="Close modal"
                className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {overrideError ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>{overrideError}</span>
              </div>
            ) : null}

            <div className="space-y-3">
              <label className="block text-xs font-semibold text-ink">
                Manager 4-Digit PIN *
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  autoComplete="one-time-code"
                  value={overridePin}
                  onChange={(e) => setOverridePin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-center font-mono text-lg tracking-[0.4em] text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs font-semibold text-ink">
                Reason for Early Clock-Out *
                <textarea
                  rows={3}
                  required
                  maxLength={250}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="e.g. Medical emergency, approved half-day release..."
                  className="mt-1 w-full rounded-xl border border-line bg-surface p-3 text-xs font-normal text-ink outline-none focus:border-accent"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={overrideBusy}
                onClick={() => setOverrideModalOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={overrideBusy}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {overrideBusy ? <RefreshCw size={13} className="animate-spin" /> : <LogOut size={13} />}
                {overrideBusy ? "Verifying..." : "Approve Early Clock-Out"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}

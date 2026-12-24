"use client";

import { Button, PageHeader, confirmAction, useToast } from "@selfx/ui";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Info,
  Link2,
  ListOrdered,
  Monitor,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Server,
  SlidersHorizontal,
  Store as StoreIcon,
  Tablet,
  Terminal,
  Trash2,
  Unlink,
  Usb,
  Warehouse,
  Wifi,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEVICE_TOKEN_KEY,
  authorizeLocalAgent,
  discoverCloudAgentPrinters,
  discoverLocalAgentPrinters,
  getAgentStatusDetails,
  getCloudAgentStatus,
  initiatePrintAgentHandoff,
  pushPrintJobsDirect,
  queryLocalNetworkPermission,
  wakeLocalAgent,
  type AgentStatusDetails,
  type CloudAgentStatusDetails,
  type DiscoveredLocalPrinter,
  type LocalNetworkPermissionState,
  type PrintJobItem,
} from "../../lib/print-transport";

type AssignedDepartmentRef = {
  id: string;
  name: string;
  counter_name: string;
  code?: string | null;
  is_active?: boolean;
};

type AssignedTerminalRef = {
  id: string;
  name: string;
  code: string;
  kind?: "pos" | "kiosk" | string;
};

type ConnectionParams = Record<string, unknown> & {
  ip?: string;
  port?: string | number;
  paper_width?: string;
  spooler_name?: string;
  device_path?: string;
  is_default?: boolean;
  pos_receipt?: boolean;
  active?: boolean;
  is_hub?: boolean;
  agent_fingerprint?: string;
};

type ApiPrinter = {
  id: string;
  name: string;
  transport: string;
  driver: string;
  status: string;
  is_active?: boolean;
  is_default?: boolean;
  is_pos_receipt?: boolean;
  last_heartbeat_at?: string | null;
  last_printed_at?: string | null;
  connection_params?: ConnectionParams | null;
  assigned_departments?: AssignedDepartmentRef[];
  backup_departments?: AssignedDepartmentRef[];
  assigned_terminals?: AssignedTerminalRef[];
};

type TerminalRow = {
  id: string;
  name: string;
  code: string;
  kind?: "pos" | "kiosk" | string;
  receipt_printer_id?: string | null;
  receipt_printer?: { id: string; name: string } | null;
};

type WarehouseDepartmentRow = {
  id: string;
  name: string;
  counter_name: string;
  code?: string | null;
  is_active: boolean;
  printer_id?: string | null;
  backup_printer_id?: string | null;
  printer?: { id: string; name: string } | null;
};

type StoreLocationRow = {
  id: string;
  name?: string;
  code?: string;
  location_role?: string;
  type?: string;
};

type PrintQueueJob = {
  id: string;
  kind: string;
  purpose?: string;
  status: string;
  printer_id?: string | null;
  sale_id?: string | null;
  order_id?: string | null;
  failure_reason?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
  command_plan?: {
    format?: string;
    metadata?: Record<string, unknown>;
  } | null;
};

type PrinterTransportOption = "agent" | "spooler" | "usb";
type PrinterDriverOption = "escpos" | "zpl" | "tspl" | "system";
type PaperWidthOption = "56mm" | "80mm" | "112mm" | "A4";

function csrf() {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function normalizeModalPaperWidth(raw?: unknown): PaperWidthOption {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "a4" || s.includes("210")) return "A4";
  if (s.includes("112")) return "112mm";
  if (s.includes("56") || s.includes("58")) return "56mm";
  return "80mm";
}

function normalizeModalTransport(raw?: string): PrinterTransportOption {
  const t = String(raw ?? "").toLowerCase();
  if (t === "spooler" || t === "browser_raw") return "spooler";
  if (t === "usb" || t === "serial" || t === "bluetooth") return "usb";
  return "agent";
}

function driverLabel(driver?: string): string {
  switch (String(driver ?? "escpos").toLowerCase()) {
    case "zpl":
      return "ZPL-II Label";
    case "tspl":
      return "TSPL2 Label";
    case "system":
      return "System / A4";
    case "epson_epos":
      return "Epson ePOS";
    case "star_webprnt":
      return "Star WebPRNT";
    case "sdk":
      return "Native SDK";
    default:
      return "ESC/POS Thermal";
  }
}

function transportLabel(transport?: string): string {
  switch (String(transport ?? "agent").toLowerCase()) {
    case "spooler":
    case "browser_raw":
      return "USB / OS Queue";
    case "usb":
      return "USB Raw Device";
    case "network":
    case "agent":
      return "LAN TCP";
    case "bluetooth":
      return "Bluetooth";
    case "serial":
      return "Serial";
    default:
      return transport || "LAN TCP";
  }
}

export default function PrintersPage() {
  const { showToast } = useToast();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState("");
  const [storeCode, setStoreCode] = useState("");
  const [locationRole, setLocationRole] = useState<"store" | "warehouse">("store");
  const [queryStoreId, setQueryStoreId] = useState<string | null>(null);

  const [printers, setPrinters] = useState<ApiPrinter[]>([]);
  const [terminals, setTerminals] = useState<TerminalRow[]>([]);
  const [departments, setDepartments] = useState<WarehouseDepartmentRow[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintQueueJob[]>([]);
  const [agentDetails, setAgentDetails] = useState<AgentStatusDetails>({ online: false });
  const [cloudAgent, setCloudAgent] = useState<CloudAgentStatusDetails>({
    online: false,
    discovered_printers: [],
  });
  const [lnaPermission, setLnaPermission] =
    useState<LocalNetworkPermissionState>("unsupported");
  const [checkingAgent, setCheckingAgent] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [storedDeviceToken, setStoredDeviceToken] = useState("");
  const [loading, setLoading] = useState(true);

  const [highlightDeptId, setHighlightDeptId] = useState<string | null>(null);
  const [highlightedApplied, setHighlightedApplied] = useState(false);

  // Add / Edit Modal
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ApiPrinter | null>(null);
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<PrinterTransportOption>("agent");
  const [driver, setDriver] = useState<string>("escpos");
  const [ip, setIp] = useState("");
  const [port, setPort] = useState("9100");
  const [spoolerName, setSpoolerName] = useState("");
  const [devicePath, setDevicePath] = useState("");
  const [paperWidth, setPaperWidth] = useState<PaperWidthOption>("80mm");
  const [active, setActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [posReceipt, setPosReceipt] = useState(true);
  const [assignedTerminals, setAssignedTerminals] = useState<string[]>([]);
  const [assignedDepartments, setAssignedDepartments] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Local Printer Discovery (USB / OS Queue)
  const [discovering, setDiscovering] = useState(false);
  const [discoveredPrinters, setDiscoveredPrinters] = useState<DiscoveredLocalPrinter[]>([]);
  const [discoverNotice, setDiscoverNotice] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<ApiPrinter | null>(null);
  const [deleting, setDeleting] = useState(false);

  // One-Screen Print Agent Pairing & Production Auto-Start Setup
  const [pairCode, setPairCode] = useState("");
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingMessage, setPairingMessage] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
  } | null>(null);
  const [headlessOpen, setHeadlessOpen] = useState(false);
  const [agentSetupModalOpen, setAgentSetupModalOpen] = useState(false);
  const [domainOrigin, setDomainOrigin] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setDomainOrigin(window.location.origin);
      setStoredDeviceToken(window.localStorage.getItem(DEVICE_TOKEN_KEY) || "");
      const params = new URLSearchParams(window.location.search);
      const qDept = params.get("highlight_dept");
      const qStore = params.get("store_id");
      if (qDept) setHighlightDeptId(qDept);
      if (qStore) setQueryStoreId(qStore);
      void queryLocalNetworkPermission().then(setLnaPermission);
    }
  }, []);

  const refreshAgent = useCallback(
    async (overrideStoreId?: string, options?: { interactive?: boolean }) => {
      setCheckingAgent(true);
      try {
        const targetStore = overrideStoreId ?? storeId ?? "";
        const [local, cloud, perm] = await Promise.all([
          getAgentStatusDetails(
            options?.interactive ? { timeoutMs: 15000, interactive: true } : 1500,
          ),
          targetStore
            ? getCloudAgentStatus(targetStore)
            : Promise.resolve<CloudAgentStatusDetails>({ online: false, discovered_printers: [] }),
          queryLocalNetworkPermission(),
        ]);
        setAgentDetails(local);
        setLnaPermission(perm);
        if (targetStore) {
          setCloudAgent(cloud);
        }
        setLastCheckedAt(new Date());
        if (typeof window !== "undefined") {
          setStoredDeviceToken(window.localStorage.getItem(DEVICE_TOKEN_KEY) || "");
        }
        return { local, cloud, lnaPermission: perm };
      } finally {
        setCheckingAgent(false);
      }
    },
    [storeId],
  );

  const loadPrintQueue = useCallback(async (targetStoreId: string) => {
    try {
      const encoded = encodeURIComponent(targetStoreId);
      const statuses = ["queued", "pending", "claimed", "expired", "failed", "dead_letter"] as const;
      const responses = await Promise.all(
        statuses.map((st) =>
          fetch(`/api/v1/print-jobs?store_id=${encoded}&status=${st}&limit=25`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          }).catch(() => null),
        ),
      );

      const merged = new Map<string, PrintQueueJob>();
      for (const res of responses) {
        if (!res || !res.ok) continue;
        const body = (await res.json().catch(() => null)) as { data?: PrintQueueJob[] } | null;
        for (const job of body?.data ?? []) {
          if (job?.id) {
            merged.set(job.id, job);
          }
        }
      }

      setPrintJobs(Array.from(merged.values()));
    } catch {
      // ignore transient queue badge fetch errors
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const requestedStoreId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("store_id")
          : null;

      const storesRes = await fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!storesRes.ok) return;
      const storesBody = (await storesRes.json()) as {
        data?: {
          stores?: StoreLocationRow[];
          stats?: { active_location_id?: string };
        };
      };
      const allStores = storesBody.data?.stores ?? [];
      const store =
        (requestedStoreId ? allStores.find((row) => row.id === requestedStoreId) : null) ??
        allStores.find((row) => row.id === storesBody.data?.stats?.active_location_id) ??
        allStores[0];
      if (!store?.id) return;

      setStoreId(store.id);
      setStoreName(store.name ?? "");
      setStoreCode(store.code ?? "");
      setLocationRole(
        store.location_role === "warehouse" || store.type === "warehouse" ? "warehouse" : "store",
      );

      const [printerRes, deptRes, terminalRes, agent, cloudStatus, perm] = await Promise.all([
        fetch(`/api/v1/printers?store_id=${encodeURIComponent(store.id)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(store.id)}/warehouse/departments`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        // Load BOTH POS and Kiosk terminals without restricting to kind=pos
        fetch(`/api/v1/stores/${encodeURIComponent(store.id)}/terminals`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        getAgentStatusDetails(1500),
        getCloudAgentStatus(store.id),
        queryLocalNetworkPermission(),
      ]);

      if (printerRes.ok) {
        const body = await printerRes.json();
        setPrinters(Array.isArray(body.data) ? body.data : []);
      }
      if (deptRes.ok) {
        const body = await deptRes.json();
        setDepartments(Array.isArray(body.data?.departments) ? body.data.departments : []);
      }
      if (terminalRes.ok) {
        const body = await terminalRes.json();
        const combined: TerminalRow[] = Array.isArray(body.data?.terminals)
          ? body.data.terminals
          : [...(body.data?.pos_terminals ?? []), ...(body.data?.kiosks ?? [])];
        setTerminals(combined);
      }
      setAgentDetails(agent);
      setCloudAgent(cloudStatus);
      setLnaPermission(perm);
      setLastCheckedAt(new Date());
      void loadPrintQueue(store.id);
    } finally {
      setLoading(false);
    }
  }, [loadPrintQueue]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeDepartments = useMemo(() => departments.filter((d) => d.is_active), [departments]);

  const highlightedDept = useMemo(
    () => (highlightDeptId ? departments.find((d) => d.id === highlightDeptId) ?? null : null),
    [departments, highlightDeptId],
  );

  // Auto-open Add Printer modal pre-checked for highlighted department when store has 0 printers
  useEffect(() => {
    if (!loading && highlightDeptId && !highlightedApplied && printers.length === 0 && highlightedDept) {
      setHighlightedApplied(true);
      setEditing(null);
      setName("");
      setTransport("agent");
      setDriver("escpos");
      setIp("");
      setPort("9100");
      setSpoolerName("");
      setDevicePath("");
      setPaperWidth("80mm");
      setActive(true);
      setIsDefault(true);
      setPosReceipt(true);
      setAssignedTerminals([]);
      setAssignedDepartments([highlightedDept.id]);
      setDiscoveredPrinters([]);
      setDiscoverNotice(null);
      setOpen(true);
    }
  }, [loading, highlightDeptId, highlightedApplied, printers.length, highlightedDept]);

  const activeCount = useMemo(
    () => printers.filter((p) => (p.is_active ?? p.connection_params?.active ?? true) !== false).length,
    [printers],
  );
  const receiptCount = useMemo(
    () =>
      printers.filter(
        (p) =>
          (p.is_active ?? true) &&
          (p.is_pos_receipt ?? p.connection_params?.pos_receipt ?? true) &&
          p.driver !== "system",
      ).length,
    [printers],
  );
  const deptsNeedingPrinter = useMemo(
    () => activeDepartments.filter((d) => !d.printer_id),
    [activeDepartments],
  );
  const terminalsNeedingPrinter = useMemo(
    () => terminals.filter((t) => !t.receipt_printer_id),
    [terminals],
  );
  const expiredJobsCount = useMemo(
    () => printJobs.filter((j) => j.status === "expired").length,
    [printJobs],
  );
  const failedJobsCount = useMemo(
    () => printJobs.filter((j) => j.status === "failed" || j.status === "dead_letter").length,
    [printJobs],
  );
  const queuedJobsCount = useMemo(
    () => printJobs.filter((j) => j.status === "queued" || j.status === "pending" || j.status === "claimed").length,
    [printJobs],
  );
  const queueAttentionCount = queuedJobsCount + expiredJobsCount + failedJobsCount;

  function copyWithFeedback(key: string, text: string, label: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    showToast(`${label} copied.`, "ok");
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
  }

  function openCreate(preselectDeptId?: string) {
    setEditing(null);
    setName("");
    setTransport("agent");
    setDriver("escpos");
    setIp("");
    setPort("9100");
    setSpoolerName("");
    setDevicePath("");
    setPaperWidth("80mm");
    setActive(true);
    setIsDefault(printers.length === 0);
    setPosReceipt(locationRole !== "warehouse");
    setAssignedTerminals([]);
    setAssignedDepartments(preselectDeptId ? [preselectDeptId] : []);
    setDiscoveredPrinters([]);
    setDiscoverNotice(null);
    setOpen(true);
  }

  function openEdit(printer: ApiPrinter) {
    const params = printer.connection_params ?? {};
    setEditing(printer);
    setName(printer.name);
    setTransport(normalizeModalTransport(printer.transport));
    setDriver(printer.driver || "escpos");
    setIp(String(params.ip ?? ""));
    setPort(String(params.port ?? "9100"));
    setSpoolerName(String(params.spooler_name ?? ""));
    setDevicePath(String(params.device_path ?? ""));
    setPaperWidth(normalizeModalPaperWidth(params.paper_width));
    setActive(printer.is_active ?? params.active !== false);
    setIsDefault(Boolean(printer.is_default ?? params.is_default));
    setPosReceipt(printer.is_pos_receipt ?? params.pos_receipt !== false);
    setAssignedTerminals(
      terminals.filter((t) => t.receipt_printer_id === printer.id).map((t) => t.id),
    );
    setAssignedDepartments(
      departments.filter((d) => d.printer_id === printer.id).map((d) => d.id),
    );
    setDiscoveredPrinters([]);
    setDiscoverNotice(null);
    setOpen(true);
  }

  async function handleDiscoverLocal() {
    setDiscovering(true);
    setDiscoverNotice(null);
    try {
      const localResult = await discoverLocalAgentPrinters(3500);
      if (localResult.ok && localResult.printers.length > 0) {
        setDiscoveredPrinters(localResult.printers);
        const physicalCount = localResult.printers.filter(
          (p) => p.connection_params?.virtual !== true,
        ).length;
        setDiscoverNotice(
          `Found ${localResult.printers.length} local printer(s)${physicalCount > 0 ? ` (${physicalCount} physical/thermal)` : ""}. Pick one below to auto-fill.`,
        );
        return;
      }

      // Seamless Cloud Heartbeat fallback (works on remote PCs & browsers blocking localhost)
      let cloudList = cloudAgent.discovered_printers;
      if (storeId && cloudList.length === 0) {
        const cloudResult = await discoverCloudAgentPrinters(storeId);
        if (cloudResult.printers.length > 0) {
          cloudList = cloudResult.printers;
        }
      }
      if (cloudList.length > 0) {
        setDiscoveredPrinters(cloudList);
        setDiscoverNotice(
          `Loaded ${cloudList.length} printer(s) reported by your store's Print Agent over Cloud. Pick one below to auto-fill.`,
        );
        return;
      }

      setDiscoveredPrinters([]);
      setDiscoverNotice(
        localResult.ok
          ? "No OS spooler queues or USB devices reported yet. Check that your printer is plugged in and turned on, or enter the queue name manually below."
          : localResult.error ||
              "Could not reach Print Agent locally or via Cloud heartbeat. Start & pair the Print Agent first, or type the queue name manually below.",
      );
    } finally {
      setDiscovering(false);
    }
  }

  function applyDiscoveredPrinter(selectedIdx: string) {
    const idx = Number(selectedIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= discoveredPrinters.length) return;
    const item = discoveredPrinters[idx];
    const cp = item.connection_params ?? {};
    const queue = String(cp.spooler_name ?? cp.queue_name ?? cp.os_printer ?? item.name ?? "").trim();
    const devPath = String(cp.device_path ?? cp.usb_path ?? cp.serial_port ?? "").trim();
    if (queue) setSpoolerName(queue);
    if (devPath) setDevicePath(devPath);
    if (!name.trim() && item.name) setName(item.name);
    if (item.transport === "usb" || (devPath && !queue)) {
      setTransport("usb");
    } else {
      setTransport("spooler");
    }
  }

  async function savePrinter() {
    if (!storeId || !name.trim()) return;
    setSaving(true);
    try {
      // Preserve ALL existing connection_params keys (spooler_name, device_path, is_hub, agent_fingerprint, etc.)
      const existingParams: ConnectionParams = { ...(editing?.connection_params ?? {}) };
      const mergedParams: ConnectionParams = {
        ...existingParams,
        paper_width: paperWidth,
        is_default: isDefault,
        pos_receipt: posReceipt,
        active,
      };

      if (transport === "agent") {
        mergedParams.ip = ip.trim();
        mergedParams.port = port.trim() || "9100";
      } else {
        // Keep existing non-edited keys intact while updating USB/Spooler fields
        if (spoolerName.trim()) {
          mergedParams.spooler_name = spoolerName.trim();
        } else {
          delete mergedParams.spooler_name;
        }
        if (devicePath.trim()) {
          mergedParams.device_path = devicePath.trim();
        } else {
          delete mergedParams.device_path;
        }
        if (ip.trim()) {
          mergedParams.ip = ip.trim();
        } else {
          delete mergedParams.ip;
        }
      }

      const payload = {
        store_id: storeId,
        name: name.trim(),
        transport,
        driver: driver || editing?.driver || "escpos",
        status: active ? (editing?.status || (transport === "agent" ? "offline" : "online")) : "offline",
        is_active: active,
        is_default: isDefault,
        is_pos_receipt: posReceipt,
        department_ids: assignedDepartments,
        terminal_ids: assignedTerminals,
        connection_params: mergedParams,
      };

      const res = await fetch(editing ? `/api/v1/printers/${editing.id}` : "/api/v1/printers", {
        method: editing ? "PUT" : "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Could not save the printer.", "error");
        return;
      }

      setOpen(false);
      showToast(editing ? "Printer & assignments updated." : "Printer added.", "ok");
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function confirmRemovePrinter() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/printers/${deleteTarget.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
      });
      if (!res.ok) {
        showToast("Could not delete that printer.", "error");
        return;
      }
      setDeleteTarget(null);
      showToast("Printer removed and unassigned.", "ok");
      await load();
    } finally {
      setDeleting(false);
    }
  }

  async function testPrint(printer: ApiPrinter) {
    const res = await fetch(`/api/v1/printers/${printer.id}/test-print`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
    });
    const body = (await res.json().catch(() => null)) as {
      data?: { job_id?: string; job?: PrintJobItem };
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      showToast(body?.error?.message || "Test print could not be queued.", "error");
      return;
    }

    const compiledJob = body?.data?.job;
    if (compiledJob && agentDetails.online) {
      const pushRes = await pushPrintJobsDirect([compiledJob], csrf());
      if (pushRes.pushed > 0) {
        showToast(`Test print sent directly to ${printer.name}!`, "ok");
      } else {
        void wakeLocalAgent();
        showToast(
          pushRes.error
            ? `Queued for ${printer.name} (direct push notice: ${pushRes.error}).`
            : `Test print queued for ${printer.name}.`,
          "ok",
        );
      }
    } else {
      if (agentDetails.online) {
        void wakeLocalAgent();
      }
      showToast(
        cloudAgent.online
          ? `Test print queued — your store Print Agent will print to ${printer.name} momentarily.`
          : `Test print queued for ${printer.name}. Start & pair Print Agent to flush the queue.`,
        "ok",
      );
    }

    if (storeId) {
      void loadPrintQueue(storeId);
    }
  }

  async function unpairThisComputer() {
    const confirmed = await confirmAction({
      title: "Unpair this computer?",
      message:
        "This clears the saved Print Agent device token from this browser. You can re-pair anytime in one click or by running the Quick connect command.",
      confirmLabel: "Unpair device",
      cancelLabel: "Keep paired",
      tone: "warning",
    });
    if (!confirmed) return;

    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(DEVICE_TOKEN_KEY);
      } catch {
        // ignore storage errors
      }
    }
    setStoredDeviceToken("");
    setPairCode("");
    setPairingMessage({
      tone: "warn",
      text: "Local browser device token cleared. Click Pair This Computer or run the Quick connect command to reconnect.",
    });
    showToast("Device token cleared from this browser.", "ok");
    void refreshAgent();
  }

  /**
   * One-Screen Pairing:
   *  1. If Chrome Local Network Access is not denied, try direct browser pairing
   *     (`authorizeLocalAgent` with interactive 15s timeout so Chrome's LNA prompt never aborts early).
   *  2. If direct localhost fetch fails or is blocked (Chrome LNA denied, Safari, Brave, Firefox, etc.),
   *     automatically initiate a 1-click Instant Handoff Popup (`127.0.0.1:19100/handoff`) and poll
   *     `refreshAgent(storeId)` every 1500ms for up to 15s until Cloud heartbeat comes online.
   *  3. Only fall back to showing the CLI command if the handoff popup is blocked or fails to report online.
   */
  async function pairThisComputer() {
    if (!storeId) {
      showToast("Select a store or warehouse first.", "error");
      return;
    }
    setPairingBusy(true);
    setPairingMessage(null);
    try {
      const currentLna = await queryLocalNetworkPermission();
      setLnaPermission(currentLna);

      let mintedDeviceToken = storedDeviceToken;
      let lastDirectAuthError: string | null = null;
      let directHttpError = false;

      const mintCliDeviceToken = async (fingerprint: string): Promise<string | null> => {
        const codeRes = await fetch("/api/v1/printers/pair-code", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({ store_id: storeId, agent_fingerprint: fingerprint }),
        });
        const codeBody = (await codeRes.json().catch(() => null)) as {
          data?: { code?: string };
          error?: { message?: string };
        } | null;
        if (!codeRes.ok || !codeBody?.data?.code) {
          setPairingMessage({
            tone: "error",
            text: codeBody?.error?.message || "Could not initiate pairing session with server.",
          });
          return null;
        }
        const generatedCode = String(codeBody.data.code);
        setPairCode(generatedCode);

        const pairRes = await fetch("/api/v1/printers/pair", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": csrf(),
          },
          body: JSON.stringify({
            code: generatedCode,
            store_id: storeId,
            agent_fingerprint: fingerprint,
          }),
        });
        const pairBody = (await pairRes.json().catch(() => null)) as {
          data?: { device_token?: string };
          error?: { message?: string };
        } | null;
        if (!pairRes.ok || !pairBody?.data?.device_token) {
          setPairingMessage({
            tone: "error",
            text: pairBody?.error?.message || "Could not authorize pairing code on server.",
          });
          return null;
        }

        const tokenVal = String(pairBody.data.device_token);
        if (typeof window !== "undefined") {
          window.localStorage.setItem(DEVICE_TOKEN_KEY, tokenVal);
        }
        setStoredDeviceToken(tokenVal);
        mintedDeviceToken = tokenVal;
        return tokenVal;
      };

      const defaultFingerprint = agentDetails.fingerprint || `web-host-${storeCode || "store"}`;

      // Path A: Try direct localhost browser pairing when LNA is not explicitly denied
      if (currentLna !== "denied") {
        const tokenVal = await mintCliDeviceToken(defaultFingerprint);
        if (!tokenVal) {
          return;
        }

        const authResult = await authorizeLocalAgent(
          {
            device_token: tokenVal,
            cloud_api_url: window.location.origin,
            agent_scope: "store",
          },
          { interactive: true, timeoutMs: 15000 },
        );

        const postAuthLna = await queryLocalNetworkPermission();
        setLnaPermission(postAuthLna);

        if (authResult.ok) {
          const { local: verified } = await refreshAgent(storeId);
          if (verified.online && verified.authorized) {
            setPairingMessage({
              tone: "ok",
              text: `Paired & verified live handshake with Print Agent v${verified.version || "2.3"} on ${authResult.baseUrl || "127.0.0.1:27182"} (scope: ${verified.scope || "store"}).`,
            });
            showToast("This computer is paired for silent thermal printing.", "ok");
            void load();
            return;
          }
          setPairingMessage({
            tone: "warn",
            text: "Device token pushed to local Print Agent, but handshake status did not confirm yet. Click Check status to verify.",
          });
          return;
        }

        directHttpError = authResult.reason === "http_error";
        lastDirectAuthError = authResult.error || null;
      }

      // Path B: Automatic Zero-Browser-Permission 1-Click Instant Handoff Popup
      const handoff = await initiatePrintAgentHandoff(storeId, csrf());
      let handoffFailureReason: string | null = null;

      if (handoff.ok && handoff.handoff_code) {
        const cloudOrigin = handoff.cloud_url || window.location.origin;
        const handoffUrl =
          handoff.handoff_url_19100 ||
          `http://127.0.0.1:19100/handoff?cloud=${encodeURIComponent(cloudOrigin)}&handoff=${encodeURIComponent(handoff.handoff_code)}`;

        const popup = window.open(
          handoffUrl,
          "selfx-print-agent-handoff",
          "width=440,height=380,resizable=yes,scrollbars=yes",
        );

        if (popup) {
          setPairingMessage({
            tone: "warn",
            text: "Instant Handoff popup opened — waiting for Print Agent on 127.0.0.1:19100 to complete Cloud pairing...",
          });

          const deadline = Date.now() + 15000;
          let pairedOverCloud = false;
          while (Date.now() < deadline) {
            await new Promise<void>((resolve) => setTimeout(resolve, 1500));
            const { cloud } = await refreshAgent(storeId);
            if (cloud.online) {
              pairedOverCloud = true;
              break;
            }
          }

          if (pairedOverCloud) {
            try {
              if (!popup.closed) popup.close();
            } catch {
              // ignore cross-origin window close restrictions
            }
            setPairingMessage({
              tone: "ok",
              text: "Paired via Print Agent Handoff — printers detected over Cloud!",
            });
            showToast("Paired via Print Agent Handoff — printers detected over Cloud!", "ok");
            void load();
            return;
          }

          handoffFailureReason =
            "Instant Handoff popup opened, but Print Agent did not report online over Cloud within 15s.";
        } else {
          handoffFailureReason =
            "Your browser blocked the Instant Handoff popup window (127.0.0.1:19100).";
        }
      } else {
        handoffFailureReason = handoff.error || "Could not initiate Print Agent Handoff.";
      }

      // Path C: Fallback to CLI Quick Connect command (only if direct pairing & handoff did not complete)
      if (!mintedDeviceToken) {
        await mintCliDeviceToken(defaultFingerprint);
      }
      setHeadlessOpen(true);
      setPairingMessage({
        tone: "warn",
        text: directHttpError && lastDirectAuthError
          ? `Local Print Agent rejected direct authorization (${lastDirectAuthError}), and Instant Handoff did not confirm (${handoffFailureReason}). Run the Quick connect command below in Terminal.`
          : `${handoffFailureReason} Ensure SelfX Print Agent is running on this computer (or open Local Agent UI at 127.0.0.1:19100), or paste the Quick connect command below — status will turn green automatically.`,
      });
    } finally {
      setPairingBusy(false);
    }
  }

  const normalizedOrigin = domainOrigin.replace(/\/+$/, "").toLowerCase();
  const agentCloudOrigin = (agentDetails.cloud_api_url || "").replace(/\/+$/, "").toLowerCase();
  const cloudDomainMismatch = Boolean(
    agentDetails.online &&
      agentDetails.authorized &&
      agentCloudOrigin &&
      normalizedOrigin &&
      agentCloudOrigin !== normalizedOrigin,
  );
  const localPairedHere = Boolean(
    agentDetails.online && agentDetails.authorized && !cloudDomainMismatch,
  );
  const cloudPaired = Boolean(cloudAgent.online);
  const effectiveAgentPaired = localPairedHere || cloudPaired;

  // Auto-poll every 5s while waiting for Print Agent to come online / finish CLI pairing
  useEffect(() => {
    if (!storeId || effectiveAgentPaired) return;
    const timer = setInterval(() => {
      void refreshAgent(storeId);
    }, 5000);
    return () => clearInterval(timer);
  }, [storeId, effectiveAgentPaired, refreshAgent]);

  const originForCli = domainOrigin || "https://your-store.selfx.in";
  const tokenForCli = storedDeviceToken || "<device_token>";
  const cliConfigureCmd = `selfx-print-agent configure --cloud ${originForCli} --token ${tokenForCli} --scope store`;
  const macPkgBuildCmd = `bash print-agent/installers/build-macos-pkg.sh --relay-addr 127.0.0.1:19100`;
  const macInstallCmd = `bash print-agent/installers/install-macos.sh --cloud "${originForCli}" --token "${tokenForCli}" --scope store`;
  const winInstallCmd = `powershell -ExecutionPolicy Bypass -File print-agent\\installers\\install-windows.ps1 -Cloud "${originForCli}" -Token "${tokenForCli}" -Scope store -RelayAddr 127.0.0.1:19100`;
  const winServiceCmd = `selfx-print-agent.exe --service --relay-addr 127.0.0.1:19100`;
  const lanRelayCmd = `selfx-print-agent --relay-addr 0.0.0.0:19100`;
  const linuxInstallCmd = `sudo bash print-agent/installers/install-linux.sh --cloud "${originForCli}" --token "${tokenForCli}" --scope store`;

  const printerSetupHref = queryStoreId
    ? `/printer-setup?store_id=${encodeURIComponent(queryStoreId)}`
    : "/printer-setup";
  const printerQueueHref = storeId
    ? `/printers/queue?store_id=${encodeURIComponent(storeId)}`
    : "/printers/queue";

  const standardDrivers: Array<{ id: PrinterDriverOption; label: string }> = [
    { id: "escpos", label: "ESC/POS Thermal" },
    { id: "zpl", label: "ZPL-II Label" },
    { id: "tspl", label: "TSPL2 Label" },
    { id: "system", label: "System / A4" },
  ];
  const isCustomLegacyDriver = !standardDrivers.some((d) => d.id === driver);

  return (
    <div className="space-y-6 pb-12">
      {/* Canonical PageHeader with active Store / Warehouse pill & inline KPI chips */}
      <PageHeader
        icon={<Printer className="h-5 w-5" />}
        title="Printers & Print Agent"
        description="Configure LAN TCP, USB OS-spooler, and barcode label printers, assign POS/Kiosk terminals and warehouse stations, and pair the Print Agent."
        chips={[
          {
            label: `${locationRole === "warehouse" ? "Warehouse" : "Retail Store"}${storeName ? ` · ${storeName}` : ""}`,
            tone: locationRole === "warehouse" ? "info" : "accent",
          },
          { label: `${printers.length} printer${printers.length === 1 ? "" : "s"}`, tone: "neutral" },
          { label: `${activeCount} active`, tone: activeCount > 0 ? "success" : "neutral" },
          { label: `${receiptCount} receipt`, tone: "neutral" },
          ...(expiredJobsCount > 0
            ? [{ label: `${expiredJobsCount} expired`, tone: "warn" as const }]
            : []),
          {
            label: localPairedHere && cloudPaired
              ? "Agent paired · Local & Cloud"
              : localPairedHere
                ? "Agent paired · Local"
                : cloudPaired
                  ? "Agent online · Cloud"
                  : cloudDomainMismatch
                    ? "Agent paired to other domain"
                    : agentDetails.online
                      ? "Agent online · Unpaired"
                      : "Agent offline",
            tone: effectiveAgentPaired
              ? "success"
              : cloudDomainMismatch
                ? "warn"
                : agentDetails.online
                  ? "info"
                  : "neutral",
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void load()}
              disabled={loading}
              title="Refresh printers"
              aria-label="Refresh printers"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Link
              href={printerQueueHref}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 shadow-2xs transition hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-950/75"
            >
              <ListOrdered size={13} />
              <span>Printer Queue</span>
              {queueAttentionCount > 0 ? (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white dark:bg-amber-400 dark:text-amber-950">
                  {queueAttentionCount}
                </span>
              ) : null}
            </Link>
            <Link
              href={printerSetupHref}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <SlidersHorizontal size={13} className="text-muted" />
              Receipt studio
              <ExternalLink size={11} className="text-muted" />
            </Link>
            <Button
              variant="primary"
              onClick={() =>
                openCreate(
                  highlightDeptId && highlightedDept && !highlightedDept.printer_id
                    ? highlightedDept.id
                    : undefined,
                )
              }
            >
              <Plus size={15} />
              Add printer
            </Button>
          </div>
        }
      />

      {/* Active Location Context Pill Strip (when Warehouse or ?store_id= override is active) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900 shadow-2xs dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-200">
        <div className="flex items-start gap-3">
          <Info size={17} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <div className="leading-relaxed">
            <span className="font-semibold">
              Print Agent powers direct sub-second thermal printing.
            </span>{" "}
            Pair this computer below or install the background OS service on a store PC to print
            POS receipts, Kiosk slips, and warehouse packing tickets silently to LAN or USB printers.
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            locationRole === "warehouse"
              ? "border-sky-300 bg-surface text-sky-700 dark:border-sky-800 dark:text-sky-300"
              : "border-accent/30 bg-accent-soft text-accent-strong"
          }`}
        >
          {locationRole === "warehouse" ? <Building2 size={12} /> : <StoreIcon size={12} />}
          {locationRole === "warehouse" ? "Warehouse" : "Retail Store"}
          {storeName ? ` · ${storeName}` : ""}
        </span>
      </div>

      {/* Highlight Dept Contextual Banner if navigated from Warehouse */}
      {highlightedDept && !highlightedDept.printer_id && printers.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent-soft/50 p-3.5 text-xs text-ink">
          <span>
            Assigning printer for warehouse department <strong>{highlightedDept.counter_name}</strong>:
            click <strong>Edit</strong> on a printer below and select it under{" "}
            <em>Assign warehouse departments</em>, or add a new printer.
          </span>
          <Button variant="primary" size="sm" onClick={() => openCreate(highlightedDept.id)}>
            <Plus size={12} />
            Add printer for {highlightedDept.counter_name}
          </Button>
        </div>
      ) : null}

      {/* Your Printers + Semantic Warning Banners */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Your printers</h2>
          <p className="text-xs text-muted">
            LAN TCP, USB OS-queue, and label printers assigned to POS counters, Kiosks, and warehouse stations.
          </p>
        </div>

        {deptsNeedingPrinter.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <div className="font-semibold">
                  {deptsNeedingPrinter.length} warehouse department(s) need a printer
                </div>
                <div className="text-[11.5px] opacity-90">
                  {deptsNeedingPrinter.map((d) => d.counter_name).join(", ")}
                </div>
              </div>
            </div>
            <Link
              href="/warehouse"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-surface px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-950/60"
            >
              <Warehouse size={13} />
              View warehouse
              <ExternalLink size={11} />
            </Link>
          </div>
        ) : null}

        {terminalsNeedingPrinter.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <div className="font-semibold">
                  {terminalsNeedingPrinter.length} terminal(s) using branch default receipt printer
                </div>
                <div className="text-[11.5px] opacity-90">
                  {terminalsNeedingPrinter
                    .map((t) => `${t.code} · ${t.name}${t.kind === "kiosk" ? " (Kiosk)" : ""}`)
                    .join(", ")}
                </div>
              </div>
            </div>
            <Link
              href="/pos-terminals"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300 bg-surface px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-100 dark:hover:bg-amber-950/60"
            >
              <Monitor size={13} />
              View terminals
              <ExternalLink size={11} />
            </Link>
          </div>
        ) : null}

        {loading ? (
          <div className="rounded-2xl border border-line bg-surface p-10 text-center text-muted">
            <RefreshCw size={18} className="mx-auto animate-spin text-accent" />
            <p className="mt-2 text-xs">Loading printers and assignments...</p>
          </div>
        ) : printers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface px-4 py-12 text-center">
            <Printer size={26} className="mx-auto text-muted/60" />
            <p className="mt-2 text-sm font-semibold text-ink">No printers configured yet</p>
            <p className="mt-1 text-xs text-muted">
              Add your thermal or label printers here, then link them to POS counters, Kiosks, and Warehouse stations.
            </p>
            <div className="mt-4">
              <Button variant="primary" onClick={() => openCreate()}>
                <Plus size={14} />
                Add printer
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {printers.map((printer) => {
              const linkedDepts =
                printer.assigned_departments ?? departments.filter((d) => d.printer_id === printer.id);
              const backupDepts =
                printer.backup_departments ?? departments.filter((d) => d.backup_printer_id === printer.id);
              // Combine server-returned assigned_terminals + full terminals list (including Kiosks!)
              const linkedTermMap = new Map<string, AssignedTerminalRef>();
              for (const t of printer.assigned_terminals ?? []) {
                linkedTermMap.set(t.id, t);
              }
              for (const t of terminals) {
                if (t.receipt_printer_id === printer.id) {
                  linkedTermMap.set(t.id, { id: t.id, name: t.name, code: t.code, kind: t.kind });
                }
              }
              const linkedTerms = Array.from(linkedTermMap.values());

              const isPrinterActive = printer.is_active ?? printer.connection_params?.active !== false;
              const isPrinterDefault = Boolean(printer.is_default ?? printer.connection_params?.is_default);
              const isPrinterPosReceipt =
                printer.is_pos_receipt ?? printer.connection_params?.pos_receipt !== false;
              const isUsbOrSpooler =
                printer.transport === "spooler" ||
                printer.transport === "usb" ||
                printer.transport === "browser_raw";

              const targetSummary = isUsbOrSpooler
                ? [
                    transportLabel(printer.transport),
                    printer.connection_params?.spooler_name
                      ? `Queue: ${String(printer.connection_params.spooler_name)}`
                      : null,
                    printer.connection_params?.device_path
                      ? String(printer.connection_params.device_path)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : `${transportLabel(printer.transport)} · ${
                    printer.connection_params?.ip || "No IP set"
                  }${printer.connection_params?.port ? `:${printer.connection_params.port}` : ""}`;

              return (
                <article
                  key={printer.id}
                  className={`flex flex-col justify-between rounded-2xl border bg-surface p-4 shadow-2xs transition hover:border-accent/35 hover:shadow-xs ${
                    isPrinterActive ? "border-line" : "border-line opacity-75"
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span
                          className={`grid size-10 shrink-0 place-items-center rounded-xl border ${
                            isUsbOrSpooler
                              ? "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                              : "border-accent/20 bg-accent-soft text-accent"
                          }`}
                        >
                          {isUsbOrSpooler ? <Usb size={18} /> : <Printer size={18} />}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-sm font-semibold text-ink">{printer.name}</h3>
                            {isPrinterDefault ? (
                              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent-strong">
                                Default
                              </span>
                            ) : null}
                            {isPrinterPosReceipt ? (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                                Receipt
                              </span>
                            ) : null}
                            <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-muted">
                              {driverLabel(printer.driver)}
                            </span>
                            {!isPrinterActive ? (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-muted">
                                Inactive
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-[12px] text-muted">
                            {targetSummary}
                            {printer.connection_params?.paper_width
                              ? ` · ${String(printer.connection_params.paper_width)}`
                              : ""}
                          </p>
                          {printer.last_printed_at ? (
                            <p className="mt-0.5 text-[10.5px] text-faint">
                              Last print {new Date(printer.last_printed_at).toLocaleString()}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                          printer.status === "online"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : "border-line bg-bg text-muted"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            printer.status === "online" ? "bg-emerald-500" : "bg-muted"
                          }`}
                        />
                        {printer.status}
                      </span>
                    </div>

                    {/* Two Side-by-Side Assignment Boxes */}
                    <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="rounded-xl border border-line bg-bg/60 p-3">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted">
                          <Warehouse size={11} />
                          <span>Assigned departments</span>
                        </div>
                        {linkedDepts.length === 0 && backupDepts.length === 0 ? (
                          <p className="mt-1.5 text-[11px] text-muted">
                            No warehouse departments linked
                          </p>
                        ) : (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {linkedDepts.map((dept) => (
                              <span
                                key={`primary-${dept.id}`}
                                title={
                                  dept.counter_name && dept.counter_name !== dept.name
                                    ? `Primary printer for ${dept.name} (${dept.counter_name})`
                                    : `Primary printer for ${dept.name}`
                                }
                                className="inline-flex items-center rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                              >
                                Primary: {dept.name || dept.counter_name}
                              </span>
                            ))}
                            {backupDepts.map((dept) => (
                              <span
                                key={`backup-${dept.id}`}
                                title={
                                  dept.counter_name && dept.counter_name !== dept.name
                                    ? `Failover backup printer for ${dept.name} (${dept.counter_name})`
                                    : `Failover backup printer for ${dept.name}`
                                }
                                className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                              >
                                Backup: {dept.name || dept.counter_name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-line bg-bg/60 p-3">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted">
                          <Monitor size={11} />
                          <span>Assigned POS &amp; Kiosks</span>
                        </div>
                        {linkedTerms.length === 0 ? (
                          <p className="mt-1.5 text-[11px] text-muted">
                            {isPrinterDefault && isPrinterPosReceipt
                              ? "Default receipt printer for unassigned terminals"
                              : "No terminals assigned"}
                          </p>
                        ) : (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {linkedTerms.map((term) => (
                              <span
                                key={term.id}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                  term.kind === "kiosk"
                                    ? "border-accent/25 bg-accent-soft text-accent-strong"
                                    : "border-line bg-surface text-ink"
                                }`}
                                title={term.name}
                              >
                                {term.kind === "kiosk" ? <Tablet size={10} /> : <Monitor size={10} />}
                                {term.code}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer Buttons */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                    <div className="flex items-center gap-2">
                      <Button variant="secondary" size="sm" onClick={() => openEdit(printer)}>
                        <SlidersHorizontal size={12} className="text-muted" />
                        Edit
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => void testPrint(printer)}>
                        <Printer size={12} className="text-muted" />
                        Test print
                      </Button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(printer)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-xl px-2.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
                    >
                      Delete
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* =====================================================================
          SELFX PRINT AGENT CONNECTION CARD (IMAGE 15 REDESIGN)
         ===================================================================== */}
      <section
        className={`space-y-4 rounded-2xl border bg-surface p-5 shadow-xs transition-colors ${
          effectiveAgentPaired
            ? "border-emerald-300/70 dark:border-emerald-800/60"
            : "border-amber-300/70 dark:border-amber-800/60"
        }`}
      >
        {/* Top Row: Tinted printer-link icon badge + title/subtitle + live status pill */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`grid size-10 shrink-0 place-items-center rounded-xl border ${
                effectiveAgentPaired
                  ? "border-emerald-300/60 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/45 dark:text-emerald-300"
                  : "border-amber-300/60 bg-amber-50 text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/45 dark:text-amber-300"
              }`}
            >
              <Link2 size={18} />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold tracking-tight text-ink">
                SelfX Print Agent connection
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Pair this computer in one click, or copy your Quick connect command.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-semibold ${
              effectiveAgentPaired
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                : cloudDomainMismatch
                  ? "border-amber-300/80 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200"
                  : agentDetails.online
                    ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/40 dark:text-sky-300"
                    : "border-amber-300/80 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/45 dark:text-amber-200"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                effectiveAgentPaired
                  ? "bg-emerald-500 animate-pulse"
                  : cloudDomainMismatch
                    ? "bg-amber-500"
                    : agentDetails.online
                      ? "bg-sky-500 animate-pulse"
                      : "bg-amber-500"
              }`}
            />
            {localPairedHere && cloudPaired
              ? `Paired · Local & Cloud · v${agentDetails.version || cloudAgent.version || "2.3"}`
              : localPairedHere
                ? `Paired · Local · v${agentDetails.version || "2.3"}`
                : cloudPaired
                  ? `Online · Cloud (${cloudAgent.platform || "Store PC"}${cloudAgent.version ? ` v${cloudAgent.version}` : ""})`
                  : cloudDomainMismatch
                    ? "Paired to another domain"
                    : agentDetails.online
                      ? `Running locally · v${agentDetails.version || "2.3"}`
                      : "Print Agent offline"}
          </span>
        </div>

        {/* Chrome 142+ Local Network Access Denied Banner */}
        {lnaPermission === "denied" && !effectiveAgentPaired ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="leading-relaxed">
                Chrome is blocking direct localhost access for this site — click{" "}
                <strong>Pair This Computer</strong> (uses Instant Handoff Popup with zero Chrome
                settings needed), or click the site settings icon left of the URL bar →{" "}
                <strong>Local network access</strong> → <strong>Allow</strong>.
              </div>
            </div>
          </div>
        ) : null}

        {/* Domain Mismatch Banner (e.g., local agent pointed at localhost while browsing live domain) */}
        {cloudDomainMismatch ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="leading-relaxed">
                <span className="font-semibold">Local Print Agent is currently paired to a different server:</span>{" "}
                <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">
                  {agentDetails.cloud_api_url}
                </code>
                . Switch it to{" "}
                <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[11px] dark:bg-amber-900/60">
                  {domainOrigin}
                </code>{" "}
                so live orders &amp; receipts route here.
              </div>
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={pairingBusy || !storeId}
              onClick={() => void pairThisComputer()}
            >
              <Zap size={12} />
              Switch &amp; Pair Here
            </Button>
          </div>
        ) : null}

        {/* Cloud-only Connected Notice (when running on remote PC or Safari blocked localhost) */}
        {!agentDetails.online && cloudPaired ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200">
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="leading-relaxed">
                <span className="font-semibold">Store Print Agent is online via Cloud heartbeat</span>
                {typeof cloudAgent.seconds_ago === "number"
                  ? ` (seen ${cloudAgent.seconds_ago}s ago)`
                  : ""}
                {cloudAgent.discovered_printers.length > 0
                  ? ` · ${cloudAgent.discovered_printers.filter((p) => p.connection_params?.virtual !== true).length || cloudAgent.discovered_printers.length} printer(s) detected on store PC.`
                  : "."}{" "}
                Silent printing &amp; remote printer discovery work automatically even without direct localhost browser access.
              </div>
            </div>
          </div>
        ) : null}

        {/* Offline 2-Step Quick Start Helper (only when neither Local nor Cloud Agent is active) */}
        {!effectiveAgentPaired && !agentDetails.online ? (
          <div className="rounded-xl border border-line bg-bg/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink">
                How to connect a printer in 2 quick steps
              </span>
              <span className="text-[11px] text-muted">
                Auto-checking every 5s…
              </span>
            </div>
            <ol className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-muted">
              <li>
                <span className="font-semibold text-ink">1. Start Print Agent on the printer PC:</span>{" "}
                Run the background installer for macOS, Windows, or Linux (click{" "}
                <button
                  type="button"
                  onClick={() => setHeadlessOpen(true)}
                  className="cursor-pointer font-semibold text-accent underline-offset-2 hover:underline"
                >
                  Advanced &amp; OS Installers
                </button>{" "}
                below) so it auto-starts on boot.
              </li>
              <li>
                <span className="font-semibold text-ink">2. Pair &amp; Discover:</span>{" "}
                Click <strong className="text-ink">Pair This Computer</strong> below (or paste the Quick connect command on a remote store PC), then click <strong className="text-ink">Add printer → USB / OS Queue → Discover</strong> to select your thermal printer.
              </li>
            </ol>
          </div>
        ) : null}

        {/* Soft Tinted Info Box + Quick Links */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info/20 bg-info-soft/50 p-3.5 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 text-ink">
            <Info size={16} className="mt-0.5 shrink-0 text-info" />
            <p className="leading-relaxed">
              <span className="font-semibold">Direct silent thermal printing:</span> SelfX Print Agent runs quietly on your store computer to deliver sub-second receipts, kitchen/warehouse slips, and barcode labels straight to LAN TCP or USB printers — no browser print dialog required.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!effectiveAgentPaired || lnaPermission === "denied" ? (
              <a
                href="http://127.0.0.1:19100"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted"
                title="Open local SelfX Print Agent UI directly on 127.0.0.1:19100"
              >
                <ExternalLink size={12} className="text-muted" />
                <span>Open Local Agent UI (127.0.0.1:19100)</span>
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => void refreshAgent(undefined, { interactive: true })}
              disabled={checkingAgent}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-60"
              title="Re-check local Print Agent status"
            >
              <RefreshCw size={12} className={checkingAgent ? "animate-spin text-accent" : "text-muted"} />
              Check status
            </button>
            <button
              type="button"
              onClick={() => setAgentSetupModalOpen(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-info/25 bg-surface px-2.5 text-[11.5px] font-semibold text-info transition hover:bg-info-soft/40"
              title="View Auto-Start & Local LAN Relay setup instructions"
            >
              <span>Auto-Start &amp; LAN Relay</span>
              <ArrowRight size={12} />
            </button>
          </div>
        </div>

        {/* Live Handshake / Pairing Result Banner */}
        {pairingMessage ? (
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
              pairingMessage.tone === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
                : pairingMessage.tone === "warn"
                  ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/35 dark:text-amber-200"
                  : "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
            }`}
          >
            {pairingMessage.tone === "ok" ? (
              <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            )}
            <span className="leading-relaxed">{pairingMessage.text}</span>
          </div>
        ) : null}

        {/* Quick Connect Single-Row Bar */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="quick-connect-cmd"
              className="text-xs font-semibold text-ink"
            >
              Quick connect
            </label>
            <span className="text-[11px] text-muted">
              {storedDeviceToken
                ? "Ready to paste in terminal on any store PC"
                : "Click Pair This Computer to generate & link your device token"}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              id="quick-connect-cmd"
              type="text"
              readOnly
              value={cliConfigureCmd}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => copyWithFeedback("quick-connect", cliConfigureCmd, "Quick connect command")}
                className="h-10 px-3.5"
              >
                {copiedKey === "quick-connect" ? (
                  <>
                    <Check size={13} className="text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy size={13} />
                    Copy connect command
                  </>
                )}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={pairingBusy || !storeId}
                onClick={() => void pairThisComputer()}
                className="h-10 px-4"
              >
                <Zap size={13} />
                {pairingBusy ? "Pairing..." : "Pair This Computer"}
              </Button>
            </div>
          </div>
        </div>

        {/* Single-Row Collapsible Accordion: Advanced — Cloud URL, Store ID, Device Token & OS Installers */}
        <div className="overflow-hidden rounded-xl border border-line bg-bg/50">
          <button
            type="button"
            onClick={() => setHeadlessOpen((v) => !v)}
            aria-expanded={headlessOpen}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-surface-muted/60"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Terminal size={14} className="shrink-0 text-muted" />
              <span className="truncate text-xs font-semibold text-ink">
                Advanced — Cloud URL, Store ID, Device Token &amp; OS Installers
              </span>
            </div>
            {headlessOpen ? (
              <ChevronUp size={15} className="shrink-0 text-muted" />
            ) : (
              <ChevronDown size={15} className="shrink-0 text-muted" />
            )}
          </button>

          {headlessOpen ? (
            <div className="space-y-4 border-t border-line bg-surface p-4 text-xs">
              {/* Connection Metadata Cards + Unpair */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted">Cloud URL</div>
                    <div className="truncate font-mono text-xs text-ink">{domainOrigin || "—"}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyWithFeedback("origin", originForCli, "Cloud URL")}
                    className="shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted hover:text-ink"
                    title="Copy Cloud URL"
                  >
                    {copiedKey === "origin" ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      {locationRole === "warehouse" ? "Warehouse ID" : "Store ID"}
                    </div>
                    <div className="truncate font-mono text-xs text-ink">{storeId || "—"}</div>
                  </div>
                  {storeId ? (
                    <button
                      type="button"
                      onClick={() => copyWithFeedback("storeId", storeId, "Location ID")}
                      className="shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted hover:text-ink"
                      title="Copy Location ID"
                    >
                      {copiedKey === "storeId" ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                    </button>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted">
                      {storedDeviceToken ? "Device Token" : "Last Pair Code"}
                    </div>
                    <div className="truncate font-mono text-xs font-semibold text-ink">
                      {storedDeviceToken
                        ? `${storedDeviceToken.slice(0, 14)}…`
                        : pairCode || "Not paired yet"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {storedDeviceToken ? (
                      <>
                        <button
                          type="button"
                          onClick={() => copyWithFeedback("token", storedDeviceToken, "Device token")}
                          className="cursor-pointer rounded-lg border border-line bg-surface p-1.5 text-muted hover:text-ink"
                          title="Copy Device Token"
                        >
                          {copiedKey === "token" ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void unpairThisComputer()}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/60"
                          title="Clear saved device token from this browser"
                        >
                          <Unlink size={11} />
                          Unpair
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* OS Service Overview */}
              <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-info/20 bg-info-soft/40 p-3 text-[11px] text-ink sm:grid-cols-3">
                <div>
                  <div className="font-semibold">Windows Service (--service)</div>
                  <p className="mt-0.5 text-muted">
                    Starts before Windows login via SCM (<code>install-windows.ps1</code> or Inno Setup <code>selfx-print-agent.iss</code>).
                  </p>
                </div>
                <div>
                  <div className="font-semibold">macOS .pkg / LaunchAgent</div>
                  <p className="mt-0.5 text-muted">
                    Build a double-click <code>.pkg</code> with <code>build-macos-pkg.sh</code> or install via LaunchAgent script.
                  </p>
                </div>
                <div>
                  <div className="font-semibold">Local LAN Relay (Port 19100)</div>
                  <p className="mt-0.5 text-muted">
                    Status UI &amp; JSON at <code>http://127.0.0.1:19100/status</code>; pass <code>--relay-addr 0.0.0.0:19100</code> for &lt;50ms LAN counter prints.
                  </p>
                </div>
              </div>

              {/* OS Installer & CLI Commands */}
              <div className="space-y-3">
                {(
                  [
                    {
                      id: "cli",
                      title: "Quick CLI Configure (Headless / Safari / Remote PC)",
                      cmd: cliConfigureCmd,
                    },
                    {
                      id: "windows",
                      title: "Windows Native SCM Service (--service, Admin PowerShell)",
                      cmd: winInstallCmd,
                    },
                    {
                      id: "macos",
                      title: "macOS LaunchAgent Auto-Start (print-agent/installers/)",
                      cmd: macInstallCmd,
                    },
                    {
                      id: "macos-pkg",
                      title: "macOS Universal .pkg Installer Builder",
                      cmd: macPkgBuildCmd,
                    },
                    {
                      id: "lan-relay",
                      title: "Local LAN Relay (Accept Counter Prints on Port 19100)",
                      cmd: lanRelayCmd,
                    },
                    {
                      id: "linux",
                      title: "Linux systemd Service (print-agent/installers/)",
                      cmd: linuxInstallCmd,
                    },
                  ] as const
                ).map((entry) => (
                  <div key={entry.id} className="space-y-1">
                    <div className="text-[11px] font-semibold text-ink">{entry.title}</div>
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2">
                      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-ink">
                        {entry.cmd}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyWithFeedback(entry.id, entry.cmd, entry.title)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                      >
                        {copiedKey === entry.id ? (
                          <>
                            <Check size={12} className="text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy size={12} className="text-muted" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Subtle Footer: Last checked & status */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3 text-[11px] text-muted">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              Last checked:{" "}
              <span className="font-medium text-ink">
                {lastCheckedAt ? lastCheckedAt.toLocaleTimeString() : "Checking…"}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {agentDetails.online
                ? localPairedHere
                  ? `Local bridge: ${agentDetails.base_url || "127.0.0.1:27182"}${agentDetails.scope ? ` (scope: ${agentDetails.scope})` : ""}`
                  : cloudDomainMismatch
                    ? `Local bridge pointed to ${agentDetails.cloud_api_url}`
                    : `Local bridge reachable (${agentDetails.base_url || "127.0.0.1:27182"}) · Awaiting pairing`
                : "Local bridge not reachable on this browser"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {cloudPaired
                ? `Cloud heartbeat: active${typeof cloudAgent.seconds_ago === "number" ? ` (${cloudAgent.seconds_ago}s ago)` : ""}`
                : "Cloud heartbeat: waiting for store PC"}
            </span>
          </div>
          <Link
            href={printerQueueHref}
            className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:underline dark:text-amber-300"
          >
            <span>Open Printer Queue</span>
            <ArrowRight size={11} />
          </Link>
        </div>
      </section>

      {/* =====================================================================
          ADD / EDIT PRINTER MODAL
         ===================================================================== */}
      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-start justify-between border-b border-line px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Printer size={18} />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-ink">
                    {editing ? "Edit printer" : "Add printer"}
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Configure hardware transport, driver, paper width, and POS/Kiosk/Warehouse assignments.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-ink">
                      {transportLabel(transport)}
                    </span>
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                      {driverLabel(driver)}
                    </span>
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                      {paperWidth}
                    </span>
                    {isDefault ? (
                      <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                        Default
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* Printer Details & Driver */}
              <section className="space-y-3 rounded-2xl border border-line p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-ink">
                  <Pencil size={12} className="text-accent" />
                  <span>Printer details &amp; driver</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-ink">
                    Printer name *
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="e.g. Counter 1 Thermal / Packing Desk"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink">
                    Printer driver
                    <select
                      value={driver}
                      onChange={(e) => setDriver(e.target.value)}
                      className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                    >
                      {standardDrivers.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                      {isCustomLegacyDriver ? (
                        <option value={driver}>{driverLabel(driver)}</option>
                      ) : null}
                    </select>
                  </label>
                </div>
              </section>

              {/* Connection & Paper Width (for BOTH USB and LAN) */}
              <section className="space-y-3 rounded-2xl border border-line p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-ink">
                  <Wifi size={12} className="text-accent" />
                  <span>Connection &amp; paper width</span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "agent", label: "LAN TCP", icon: Wifi },
                      { id: "spooler", label: "USB / OS Queue", icon: Usb },
                      { id: "usb", label: "Raw USB Device", icon: Terminal },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const selected = transport === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setTransport(opt.id);
                          if (
                            (opt.id === "spooler" || opt.id === "usb") &&
                            discoveredPrinters.length === 0 &&
                            (agentDetails.online || cloudAgent.discovered_printers.length > 0)
                          ) {
                            void handleDiscoverLocal();
                          }
                        }}
                        className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold transition ${
                          selected
                            ? "border-accent bg-accent-soft text-accent-strong"
                            : "border-line bg-surface text-muted hover:text-ink"
                        }`}
                      >
                        <Icon size={13} />
                        <span className="truncate">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                {transport === "agent" ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="text-[11.5px] font-semibold text-ink sm:col-span-2">
                      IP address
                      <input
                        value={ip}
                        onChange={(event) => setIp(event.target.value)}
                        placeholder="e.g. 192.168.1.120"
                        className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="text-[11.5px] font-semibold text-ink">
                      TCP Port
                      <input
                        value={port}
                        onChange={(event) => setPort(event.target.value)}
                        placeholder="9100"
                        className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-line bg-bg/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-ink">
                        Local USB &amp; OS Spooler Discovery
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={discovering}
                        onClick={() => void handleDiscoverLocal()}
                      >
                        <Search size={12} className={discovering ? "animate-pulse" : ""} />
                        {discovering ? "Scanning..." : "Discover Local Printers"}
                      </Button>
                    </div>

                    {discoverNotice ? (
                      <p className="text-[11px] text-muted">{discoverNotice}</p>
                    ) : null}

                    {discoveredPrinters.length > 0 ? (
                      <label className="block text-[11.5px] font-semibold text-ink">
                        Detected printers on this computer
                        <select
                          defaultValue=""
                          onChange={(e) => applyDiscoveredPrinter(e.target.value)}
                          className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-accent/40 bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                        >
                          <option value="">Select a discovered queue / USB printer...</option>
                          {discoveredPrinters.map((dp, idx) => {
                            const q = String(
                              dp.connection_params?.spooler_name ??
                                dp.connection_params?.device_path ??
                                dp.name,
                            );
                            const isVirtual = dp.connection_params?.virtual === true;
                            const isOsDefault = dp.connection_params?.is_default === true;
                            const badge = isVirtual
                              ? " [Virtual PDF — skip]"
                              : isOsDefault
                                ? " [OS Default]"
                                : "";
                            return (
                              <option key={`${dp.name}-${idx}`} value={String(idx)}>
                                {dp.name} ({dp.transport} · {q}){badge}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                    ) : null}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="text-[11.5px] font-semibold text-ink">
                        Spooler Queue Name
                        <input
                          value={spoolerName}
                          onChange={(e) => setSpoolerName(e.target.value)}
                          placeholder="e.g. TVS_RP3200"
                          className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                        />
                      </label>
                      <label className="text-[11.5px] font-semibold text-ink">
                        Device Path (Optional)
                        <input
                          value={devicePath}
                          onChange={(e) => setDevicePath(e.target.value)}
                          placeholder="e.g. /dev/usb/lp0 or COM3"
                          className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs font-normal text-ink outline-none focus:border-accent"
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* Paper Width Selector — ALWAYS shown for BOTH LAN and USB/Spooler */}
                <div>
                  <label className="block text-[11.5px] font-semibold text-ink">
                    Paper width
                  </label>
                  <div className="mt-1.5 grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {(
                      [
                        { id: "56mm", label: "56mm", hint: "2 in compact" },
                        { id: "80mm", label: "80mm", hint: "3 in standard" },
                        { id: "112mm", label: "112mm", hint: "4 in wide" },
                        ...(driver === "system" || paperWidth === "A4"
                          ? [{ id: "A4" as const, label: "A4", hint: "Full sheet" }]
                          : []),
                      ] as const
                    ).map((opt) => {
                      const selected = paperWidth === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPaperWidth(opt.id)}
                          className={`cursor-pointer rounded-xl border px-3 py-2 text-left transition ${
                            selected
                              ? "border-accent bg-accent-soft text-accent-strong"
                              : "border-line bg-bg text-ink hover:border-accent/40"
                          }`}
                        >
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div className="text-[10px] text-muted">{opt.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Options */}
              <section className="space-y-2.5 rounded-2xl border border-line p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-ink">
                  <SlidersHorizontal size={12} className="text-accent" />
                  <span>Options</span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-bg/50 px-3 py-2.5 text-xs font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => setActive((v) => !v)}
                      className="size-4 cursor-pointer rounded border-line accent-accent"
                    />
                    <span>Active</span>
                  </label>

                  <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-bg/50 px-3 py-2.5 text-xs font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={isDefault}
                      onChange={() => setIsDefault((v) => !v)}
                      className="size-4 cursor-pointer rounded border-line accent-accent"
                    />
                    <span>Default printer</span>
                  </label>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-bg/50 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={posReceipt}
                    onChange={() => setPosReceipt((v) => !v)}
                    className="mt-0.5 size-4 cursor-pointer rounded border-line accent-accent"
                  />
                  <div>
                    <div className="text-xs font-semibold text-ink">POS &amp; Kiosk customer receipts</div>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">
                      Assign POS counters and Kiosks below so each terminal prints to this device. Unassigned terminals use the branch default receipt printer.
                    </p>
                  </div>
                </label>
              </section>

              {/* Assignments: BOTH POS & Kiosk Terminals + Warehouse Departments */}
              <section className="space-y-3 rounded-2xl border border-line p-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <Warehouse size={12} className="text-sky-600 dark:text-sky-400" />
                    <span>Assignments</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Link POS registers, Kiosk stations, and warehouse fulfillment departments to this printer.
                  </p>
                </div>

                {/* Assign POS & Kiosk Terminals */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                    <Monitor size={12} className="text-muted" />
                    <span>Assign POS &amp; Kiosk terminals</span>
                  </div>
                  {terminals.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line bg-bg/40 p-3 text-center text-[11px] text-muted">
                      No POS or Kiosk terminals configured yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-line rounded-xl border border-line">
                      {terminals.map((t) => {
                        const checked = assignedTerminals.includes(t.id);
                        const onOther = t.receipt_printer_id && (!editing || t.receipt_printer_id !== editing.id);
                        const isKiosk = t.kind === "kiosk";
                        return (
                          <label
                            key={t.id}
                            className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition ${
                              checked ? "bg-accent-soft/40" : "hover:bg-bg/50"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setAssignedTerminals((curr) =>
                                    checked ? curr.filter((id) => id !== t.id) : [...curr, t.id],
                                  )
                                }
                                className="size-4 cursor-pointer rounded border-line accent-accent"
                              />
                              <span className="truncate font-semibold text-ink">{t.name}</span>
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                  isKiosk
                                    ? "bg-accent-soft text-accent-strong"
                                    : "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300"
                                }`}
                              >
                                {isKiosk ? "Kiosk" : "POS"}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[11px] text-muted">{t.code}</span>
                              {checked ? (
                                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                  Assigned
                                </span>
                              ) : onOther ? (
                                <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                  On {t.receipt_printer?.name || "other"}
                                </span>
                              ) : (
                                <span className="rounded-md bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                                  Default
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Assign Warehouse Departments */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                    <Warehouse size={12} className="text-muted" />
                    <span>Assign warehouse departments</span>
                  </div>
                  {departments.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-line bg-bg/40 p-3 text-center text-[11px] text-muted">
                      No warehouse departments yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-line rounded-xl border border-line">
                      {departments.map((d) => {
                        const checked = assignedDepartments.includes(d.id);
                        const onOther = d.printer_id && (!editing || d.printer_id !== editing.id);
                        return (
                          <label
                            key={d.id}
                            className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition ${
                              checked ? "bg-sky-50/60 dark:bg-sky-950/25" : "hover:bg-bg/50"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setAssignedDepartments((curr) =>
                                    checked ? curr.filter((id) => id !== d.id) : [...curr, d.id],
                                  )
                                }
                                className="size-4 cursor-pointer rounded border-line accent-accent"
                              />
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-ink">{d.counter_name}</div>
                                {d.name !== d.counter_name ? (
                                  <div className="truncate text-[10.5px] text-muted">{d.name}</div>
                                ) : null}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {!d.is_active ? (
                                <span className="rounded-md bg-bg px-1.5 py-0.5 text-[10px] text-muted">
                                  Inactive
                                </span>
                              ) : null}
                              {editing && d.backup_printer_id === editing.id && !checked ? (
                                <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                                  Backup
                                </span>
                              ) : null}
                              {checked ? (
                                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                                  Assigned
                                </span>
                              ) : onOther ? (
                                <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                                  On {d.printer?.name || "other"}
                                </span>
                              ) : (
                                <span className="rounded-md bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                                  Idle
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
              <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={saving || !name.trim()}
                onClick={() => void savePrinter()}
              >
                {saving ? "Saving..." : editing ? "Save changes" : "Add printer"}
                {!saving && !editing ? <Check size={14} /> : null}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* PRINT AGENT AUTO-START & LOCAL LAN RELAY SETUP MODAL */}
      {agentSetupModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-start justify-between border-b border-line px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Server size={18} />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-ink">
                    Print Agent — Auto-Start &amp; Local LAN Relay Setup
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    Zero-touch boot auto-start for Windows &amp; macOS plus sub-50ms Local LAN Relay &amp; local tray dashboard.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAgentSetupModalOpen(false)}
                className="cursor-pointer rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              <div className="space-y-3 rounded-2xl border border-sky-200/80 bg-sky-50/60 p-4 dark:border-sky-900/60 dark:bg-sky-950/30">
                <div className="flex items-center gap-2 text-xs font-bold text-sky-950 dark:text-sky-100">
                  <Info size={14} className="text-sky-600 dark:text-sky-400" />
                  <span>Auto-Start &amp; Local LAN Relay</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-[11.5px] leading-relaxed text-sky-950/90 dark:text-sky-100/90">
                  <div className="rounded-xl border border-sky-200/70 bg-surface/90 p-3 dark:border-sky-900/60 dark:bg-surface">
                    <div className="font-semibold text-ink">Windows Service</div>
                    <p className="mt-1 text-muted">
                      Runs natively under SCM with <code className="font-mono text-ink">--service</code> so printing starts at boot before user login. Use <code>install-windows.ps1</code> or build the Inno Setup installer (<code>selfx-print-agent.iss</code>).
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-200/70 bg-surface/90 p-3 dark:border-sky-900/60 dark:bg-surface">
                    <div className="font-semibold text-ink">macOS .pkg / LaunchAgent</div>
                    <p className="mt-1 text-muted">
                      Package a universal binary + LaunchAgent + postinstall via <code className="font-mono text-ink">build-macos-pkg.sh</code>, or install directly with <code className="font-mono text-ink">install-macos.sh</code>.
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-200/70 bg-surface/90 p-3 dark:border-sky-900/60 dark:bg-surface">
                    <div className="font-semibold text-ink">Local LAN Relay</div>
                    <p className="mt-1 text-muted">
                      Inspect live status &amp; pause/resume at <code className="font-mono text-ink">http://127.0.0.1:19100/status</code> (dashboard at <code>/</code>). Start with <code className="font-mono text-ink">--relay-addr 0.0.0.0:19100</code> to relay authenticated LAN counter prints in &lt;50ms.
                    </p>
                  </div>
                </div>
              </div>

              {(
                [
                  {
                    id: "modal-win-ps",
                    title: "Windows SCM Service Install (Admin PowerShell)",
                    cmd: winInstallCmd,
                  },
                  {
                    id: "modal-win-flag",
                    title: "Windows Native Service Binary Command",
                    cmd: winServiceCmd,
                  },
                  {
                    id: "modal-mac-pkg",
                    title: "macOS .pkg Installer Build (Universal + LaunchAgent)",
                    cmd: macPkgBuildCmd,
                  },
                  {
                    id: "modal-mac-sh",
                    title: "macOS Direct LaunchAgent Install",
                    cmd: macInstallCmd,
                  },
                  {
                    id: "modal-relay",
                    title: "Enable Multi-Counter Local LAN Relay (Port 19100)",
                    cmd: lanRelayCmd,
                  },
                ] as const
              ).map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="text-[11px] font-semibold text-ink">{entry.title}</div>
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2">
                    <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-ink">
                      {entry.cmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback(entry.id, entry.cmd, entry.title)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                    >
                      {copiedKey === entry.id ? (
                        <>
                          <Check size={12} className="text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy size={12} className="text-muted" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3.5">
              <a
                href="http://127.0.0.1:19100/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
              >
                Open Local Status Dashboard (127.0.0.1:19100)
                <ExternalLink size={12} />
              </a>
              <Button variant="primary" size="sm" onClick={() => setAgentSetupModalOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 size={18} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">Delete {deleteTarget.name}?</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Any linked warehouse departments, POS counters, and Kiosk terminals will be unassigned from this printer.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={deleting}
                onClick={() => void confirmRemovePrinter()}
              >
                {deleting ? "Deleting..." : "Delete printer"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

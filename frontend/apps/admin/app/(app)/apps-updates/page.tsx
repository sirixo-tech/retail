"use client";

import {
  AlertCircle,
  ArrowUpCircle,
  BarChart3,
  Boxes,
  Check,
  Copy,
  EyeOff,
  FileText,
  Globe,
  Laptop,
  Link as LinkIcon,
  Lock,
  Monitor,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  Tablet,
  Trash2,
  Truck,
  Upload,
  X,
} from "lucide-react";
import {
  AndroidIcon,
  AppleIcon,
  ErrorStateBanner,
  IosIcon,
  LinuxIcon,
  WindowsIcon,
  confirmAction,
  notify,
} from "@selfx/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader, AdminStatTile } from "../admin-ui";

type PlatformType = "windows" | "android" | "ios" | "macos" | "linux" | "web";

type DownloadLink = {
  platform: PlatformType;
  url?: string;
  store_url?: string | null;
  size?: string;
  file_size_bytes?: number | null;
  filename?: string;
  file_name?: string;
  sha256?: string | null;
  enabled?: boolean;
};

type InAppUpdate = {
  platform: PlatformType;
  version: string;
  min_version?: string | null;
  force?: boolean;
  force_update?: boolean;
  rollout_pct?: number;
  enabled?: boolean;
  notes?: string;
  release_notes?: string;
};

type CompanionApp = {
  id: string;
  key: string;
  name: string;
  tag: "System" | "Custom";
  category: string;
  description: string;
  is_active: boolean;
  platforms: PlatformType[];
  download_links: DownloadLink[];
  in_app_updates: InAppUpdate[];
  sort_order: number;
  icon?: string;
  color?: string | null;
  release_notes?: string;
  page_copy?: string | null;
};

type UploadProgressState = {
  phase: "initializing" | "uploading" | "finalizing";
  uploadId: string | null;
  fileName: string;
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  chunkIndex: number;
  totalChunks: number;
  statusText: string;
};

type PlatformConfig = {
  platform: PlatformType;
  url: string;
  store_url: string;
  filename: string;
  size: string;
  file_size_bytes: number | null;
  sha256: string;
  latest_version: string;
  min_version: string;
  force_update: boolean;
  rollout_pct: number;
  release_notes: string;
  enabled: boolean;
  upload: UploadProgressState | null;
};

type UploadInitResponse = {
  data?: {
    upload_id: string;
    chunk_size?: number;
    total_chunks?: number;
    expires_in_seconds?: number;
  };
};

type UploadChunkResponse = {
  data?: {
    upload_id: string;
    chunk_index: number;
    received_bytes: number;
  };
};

type UploadCompleteResponse = {
  data?: {
    url?: string;
    download_url?: string;
    file_name?: string;
    filename?: string;
    file_size_bytes?: number;
    size?: string;
    sha256?: string | null;
    platform?: string;
    app?: CompanionApp;
  };
};

type AppListResponse = {
  data: {
    apps: CompanionApp[];
    summary: {
      total_apps: number;
      live_links: number;
      updates_ready: number;
    };
    page_copy?: {
      title: string;
      description: string;
    };
  };
};

const DEFAULT_CHUNK_SIZE_BYTES = 1_572_864; // 1.5 MB
const MAX_UPLOAD_SIZE_BYTES = 512 * 1024 * 1024; // 512 MB
const MAX_CHUNK_RETRIES = 2;
const SHA256_RE = /^[a-fA-F0-9]{64}$/;

const PLATFORM_UPLOAD_RULES: Record<
  PlatformType,
  { accept: string; extensions: string[]; storePlaceholder: string }
> = {
  android: {
    accept: ".apk,.aab",
    extensions: [".apk", ".aab"],
    storePlaceholder: "https://play.google.com/store/apps/details?id=...",
  },
  windows: {
    accept: ".exe,.msi,.msix,.msixbundle,.zip",
    extensions: [".exe", ".msi", ".msix", ".msixbundle", ".zip"],
    storePlaceholder: "https://apps.microsoft.com/detail/...",
  },
  macos: {
    accept: ".dmg,.pkg,.zip",
    extensions: [".dmg", ".pkg", ".zip"],
    storePlaceholder: "https://apps.apple.com/app/...",
  },
  linux: {
    accept: ".appimage,.deb,.rpm,.tar.gz,.tgz,.zip",
    extensions: [".appimage", ".deb", ".rpm", ".tar.gz", ".tgz", ".zip"],
    storePlaceholder: "https://flathub.org/apps/... or Snap Store URL",
  },
  ios: {
    accept: ".ipa,.zip",
    extensions: [".ipa", ".zip"],
    storePlaceholder: "https://apps.apple.com/app/...",
  },
  web: {
    accept: ".zip",
    extensions: [".zip"],
    storePlaceholder: "https://app.example.com",
  },
};

const AVAILABLE_ICONS = [
  { id: "smartphone", label: "Phone", icon: Smartphone, color: "#10b981" },
  { id: "tablet", label: "Tablet", icon: Tablet, color: "#6366f1" },
  { id: "printer", label: "Printer", icon: Printer, color: "#06b6d4" },
  { id: "monitor", label: "Desktop", icon: Monitor, color: "#ea580c" },
  { id: "laptop", label: "Laptop", icon: Laptop, color: "#2563eb" },
  { id: "globe", label: "Web", icon: Globe, color: "#8b5cf6" },
  { id: "package", label: "Warehouse", icon: Boxes, color: "#f59e0b" },
  { id: "analytics", label: "Analytics", icon: BarChart3, color: "#ec4899" },
  { id: "shopping-bag", label: "Customer", icon: ShoppingBag, color: "#0ea5e9" },
  { id: "truck", label: "Delivery", icon: Truck, color: "#8b5cf6" },
];

const PLATFORM_META: Record<
  PlatformType,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    badgeBg: string;
  }
> = {
  windows: {
    label: "Windows",
    icon: WindowsIcon,
    color: "text-sky-500",
    badgeBg: "bg-sky-500/10 border-sky-500/20 text-sky-600 dark:text-sky-400",
  },
  android: {
    label: "Android",
    icon: AndroidIcon,
    color: "text-emerald-500",
    badgeBg: "bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400",
  },
  ios: {
    label: "iOS",
    icon: IosIcon,
    color: "text-slate-900 dark:text-slate-100",
    badgeBg: "bg-slate-500/10 border-slate-500/20 text-slate-800 dark:text-slate-200",
  },
  macos: {
    label: "macOS",
    icon: AppleIcon,
    color: "text-slate-700 dark:text-slate-300",
    badgeBg: "bg-slate-500/10 border-slate-500/20 text-slate-700 dark:text-slate-300",
  },
  linux: {
    label: "Linux",
    icon: LinuxIcon,
    color: "text-amber-500",
    badgeBg: "bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400",
  },
  web: {
    label: "Web",
    icon: Globe,
    color: "text-indigo-500",
    badgeBg: "bg-indigo-500/10 border-indigo-500/20 text-indigo-600 dark:text-indigo-400",
  },
};

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatTransferProgress(uploadedBytes: number, totalBytes: number): string {
  if (totalBytes >= 1024 * 1024) {
    const upMb = (Math.max(0, uploadedBytes) / (1024 * 1024)).toFixed(1);
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
    return `${upMb} / ${totalMb} MB`;
  }
  return `${formatFileSize(uploadedBytes)} / ${formatFileSize(totalBytes)}`;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: string }).name === "AbortError";
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  return (err as { error?: { status?: number } }).error?.status;
}

function isTransientUploadError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof TypeError) return true;
  const status = getHttpStatus(err);
  if (typeof status !== "number") return true;
  return status === 408 || status === 419 || status === 429 || status >= 500;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Upload aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Upload aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function validateFileForPlatform(platform: PlatformType, file: File): string | null {
  if (file.size <= 0) {
    return "The selected installer file is empty.";
  }
  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    return `File exceeds the 512 MB limit (selected file is ${formatFileSize(file.size)}).`;
  }
  const rules = PLATFORM_UPLOAD_RULES[platform];
  const lower = file.name.toLowerCase();
  const validExt = rules.extensions.some((ext) => lower.endsWith(ext));
  if (!validExt) {
    return `Unsupported file format for ${PLATFORM_META[platform].label}. Allowed: ${rules.extensions.join(", ")}.`;
  }
  return null;
}

function isUploadedAssetPath(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith("/api/v1/public/asset/") ||
    trimmed.startsWith("/storage/media/app-downloads/")
  );
}

export default function AppsUpdatesPage() {
  const [apps, setApps] = useState<CompanionApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [selectedApp, setSelectedApp] = useState<CompanionApp | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  // Manage Modal State
  const [editName, setEditName] = useState("");
  const [editSystemId, setEditSystemId] = useState("");
  const [editSortOrder, setEditSortOrder] = useState<number>(10);
  const [editDescription, setEditDescription] = useState("");
  const [editIsActive, setEditIsActive] = useState(true);
  const [editIcon, setEditIcon] = useState<string>("monitor");
  const [editColor, setEditColor] = useState<string>("#ea580c");
  const [editReleaseNotes, setEditReleaseNotes] = useState("");
  const [configuredPlatforms, setConfiguredPlatforms] = useState<PlatformConfig[]>([]);
  const [savingApp, setSavingApp] = useState(false);
  const [draggingPlatform, setDraggingPlatform] = useState<PlatformType | null>(null);
  const [copiedShaPlatform, setCopiedShaPlatform] = useState<PlatformType | null>(null);

  // Add Custom App Modal State
  const [newName, setNewName] = useState("");
  const [newKey, setNewKey] = useState("");
  const [newCategory, setNewCategory] = useState("Custom POS");
  const [newDescription, setNewDescription] = useState("");
  const [newIcon, setNewIcon] = useState("smartphone");
  const [newPlatform, setNewPlatform] = useState<PlatformType>("windows");
  const [newUrl, setNewUrl] = useState("");
  const [newVersion, setNewVersion] = useState("");

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const dragDepthRefs = useRef<Record<string, number>>({});
  const uploadAbortRefs = useRef<Record<string, AbortController>>({});
  const activeUploadIdsRef = useRef<Record<string, { appId: string; uploadId: string }>>({});
  const configuredPlatformsRef = useRef<PlatformConfig[]>([]);
  configuredPlatformsRef.current = configuredPlatforms;
  const editReleaseNotesRef = useRef<string>("");
  editReleaseNotesRef.current = editReleaseNotes;

  const abortServerUpload = useCallback(async (appId: string, uploadId: string) => {
    try {
      await api(`/api/v1/platform/apps/${appId}/upload/${encodeURIComponent(uploadId)}`, {
        method: "DELETE",
        keepalive: true,
      });
    } catch {
      // Best-effort cleanup of server temp chunks
    }
  }, []);

  const abortAllActiveUploads = useCallback(() => {
    const controllers = Object.values(uploadAbortRefs.current);
    uploadAbortRefs.current = {};
    controllers.forEach((ctrl) => ctrl.abort());

    const activeUploads = Object.values(activeUploadIdsRef.current);
    activeUploadIdsRef.current = {};
    activeUploads.forEach(({ appId, uploadId }) => {
      void abortServerUpload(appId, uploadId);
    });
  }, [abortServerUpload]);

  useEffect(() => {
    return () => {
      abortAllActiveUploads();
    };
  }, [abortAllActiveUploads]);

  const loadApps = useCallback(async (opts?: { silent?: boolean }) => {
    try {
      if (!opts?.silent) {
        setRefreshing(true);
        setLoadError(null);
      }
      await warmCsrf();
      const res = await api<AppListResponse>("/api/v1/platform/apps");
      if (res.data?.apps) {
        setApps(res.data.apps);
      }
      setLoadError(null);
    } catch (err) {
      if (!opts?.silent) {
        setLoadError(extractApiError(err, "Failed to load platform applications."));
      }
    } finally {
      setLoading(false);
      if (!opts?.silent) {
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadApps();
  }, [loadApps]);

  async function handleToggle(app: CompanionApp) {
    const nextState = !app.is_active;
    setApps((prev) =>
      prev.map((a) => (a.id === app.id ? { ...a, is_active: nextState } : a)),
    );

    try {
      await api(`/api/v1/platform/apps/${app.id}/toggle`, {
        method: "POST",
      });
      notify.success(`Updated visibility for ${app.name}`);
    } catch {
      setApps((prev) =>
        prev.map((a) => (a.id === app.id ? { ...a, is_active: !nextState } : a)),
      );
      notify.error("Failed to update visibility");
    }
  }

  async function handleRestoreDefaults() {
    const confirmed = await confirmAction({
      title: "Restore default applications?",
      message: "Reset retail applications suite to standard verified builds?",
      confirmLabel: "Restore",
      tone: "warning",
    });
    if (!confirmed) return;
    try {
      setRestoring(true);
      await api("/api/v1/platform/apps/restore-defaults", {
        method: "POST",
      });
      await loadApps();
      notify.success("Verified retail apps restored successfully");
    } catch {
      notify.error("Failed to restore default applications");
    } finally {
      setRestoring(false);
    }
  }

  function deriveIconFromApp(app: CompanionApp): string {
    const key = app.key.toLowerCase();
    if (key.includes("desktop") || key.includes("windows")) return "monitor";
    if (key.includes("warehouse") || key.includes("scanner")) return "package";
    if (key.includes("manager") || key.includes("analytics")) return "analytics";
    if (key.includes("kiosk")) return "tablet";
    if (key.includes("print")) return "printer";
    return "smartphone";
  }

  function closeManageModal() {
    abortAllActiveUploads();
    setDraggingPlatform(null);
    setSelectedApp(null);
  }

  function openManage(app: CompanionApp) {
    abortAllActiveUploads();
    setDraggingPlatform(null);
    setSelectedApp(app);
    setEditName(app.name);
    setEditSystemId(app.key);
    setEditSortOrder(app.sort_order ?? 10);
    setEditDescription(app.description || "");
    setEditIsActive(app.is_active);
    const initialIcon = app.icon || deriveIconFromApp(app);
    setEditIcon(initialIcon);
    const foundMeta = AVAILABLE_ICONS.find((i) => i.id === initialIcon);
    setEditColor(app.color || foundMeta?.color || "#ea580c");

    // Global fallback release notes
    setEditReleaseNotes(app.release_notes || "");

    // Build configured platforms list from app.platforms, download_links, and in_app_updates
    const allPlatforms = Array.from(
      new Set([
        ...app.platforms,
        ...(app.download_links?.map((d) => d.platform) || []),
        ...(app.in_app_updates?.map((u) => u.platform) || []),
      ]),
    ) as PlatformType[];

    const configs: PlatformConfig[] = allPlatforms.map((p) => {
      const dl = app.download_links?.find((d) => d.platform === p);
      const update = app.in_app_updates?.find((u) => u.platform === p);
      const url = dl?.url || "";
      const storeUrl = dl?.store_url || "";
      const filename =
        dl?.filename ||
        dl?.file_name ||
        (url ? url.split("/").pop() || "" : "");
      const sizeBytes = typeof dl?.file_size_bytes === "number" ? dl.file_size_bytes : null;
      const size = dl?.size || (sizeBytes ? formatFileSize(sizeBytes) : "");
      const rolloutPct =
        typeof update?.rollout_pct === "number" && Number.isFinite(update.rollout_pct)
          ? Math.max(0, Math.min(100, Math.round(update.rollout_pct)))
          : 100;
      const forceUpdate = Boolean(update?.force_update ?? update?.force ?? false);
      const isEnabled = app.platforms.includes(p) && dl?.enabled !== false;

      return {
        platform: p,
        url,
        store_url: storeUrl,
        filename,
        size,
        file_size_bytes: sizeBytes,
        sha256: dl?.sha256 ?? "",
        latest_version: update?.version || "",
        min_version: update?.min_version || "",
        force_update: forceUpdate,
        rollout_pct: rolloutPct,
        release_notes: update?.notes || update?.release_notes || "",
        enabled: isEnabled,
        upload: null,
      };
    });

    setConfiguredPlatforms(configs);
  }

  function addPlatform(platform: PlatformType) {
    if (configuredPlatforms.some((c) => c.platform === platform)) {
      setConfiguredPlatforms((prev) =>
        prev.map((c) => (c.platform === platform ? { ...c, enabled: true } : c)),
      );
      return;
    }

    setConfiguredPlatforms((prev) => [
      ...prev,
      {
        platform,
        url: "",
        store_url: "",
        filename: "",
        size: "",
        file_size_bytes: null,
        sha256: "",
        latest_version: "",
        min_version: "",
        force_update: false,
        rollout_pct: 100,
        release_notes: "",
        enabled: true,
        upload: null,
      },
    ]);
  }

  function removePlatform(platform: PlatformType) {
    if (uploadAbortRefs.current[platform]) {
      void handleCancelUpload(platform, true);
    }
    setConfiguredPlatforms((prev) => prev.filter((c) => c.platform !== platform));
  }

  function updatePlatformField<K extends keyof PlatformConfig>(
    platform: PlatformType,
    field: K,
    val: PlatformConfig[K],
  ) {
    setConfiguredPlatforms((prev) =>
      prev.map((c) => (c.platform === platform ? { ...c, [field]: val } : c)),
    );
  }

  async function handleCancelUpload(platform: PlatformType, silent = false) {
    const controller = uploadAbortRefs.current[platform];
    const active = activeUploadIdsRef.current[platform];
    delete uploadAbortRefs.current[platform];
    delete activeUploadIdsRef.current[platform];

    controller?.abort();
    updatePlatformField(platform, "upload", null);

    if (active) {
      await abortServerUpload(active.appId, active.uploadId);
    }
    if (!silent) {
      notify.info(`Cancelled ${PLATFORM_META[platform].label} installer upload`);
    }
  }

  async function handleFileUpload(platform: PlatformType, file: File) {
    if (!selectedApp) return;

    const validationError = validateFileForPlatform(platform, file);
    if (validationError) {
      notify.error(validationError);
      const input = fileInputRefs.current[platform];
      if (input) input.value = "";
      return;
    }

    // Prevent concurrent uploads on the same platform card
    if (uploadAbortRefs.current[platform]) {
      notify.info(`An upload is already in progress for ${PLATFORM_META[platform].label}.`);
      return;
    }

    const appId = selectedApp.id;
    const controller = new AbortController();
    uploadAbortRefs.current[platform] = controller;

    let serverUploadId: string | null = null;

    const setUploadProgress = (state: UploadProgressState | null) => {
      setConfiguredPlatforms((prev) =>
        prev.map((c) => (c.platform === platform ? { ...c, upload: state } : c)),
      );
    };

    try {
      const initialTotalChunks = Math.max(1, Math.ceil(file.size / DEFAULT_CHUNK_SIZE_BYTES));

      setUploadProgress({
        phase: "initializing",
        uploadId: null,
        fileName: file.name,
        uploadedBytes: 0,
        totalBytes: file.size,
        percent: 0,
        chunkIndex: 0,
        totalChunks: initialTotalChunks,
        statusText: "Initializing upload session...",
      });

      await warmCsrf();

      const initRes = await api<UploadInitResponse>(`/api/v1/platform/apps/${appId}/upload/init`, {
        method: "POST",
        body: JSON.stringify({
          platform,
          filename: file.name,
          total_size: file.size,
          total_chunks: initialTotalChunks,
          mime_type: file.type || "application/octet-stream",
        }),
        signal: controller.signal,
      });

      const uploadId = initRes?.data?.upload_id?.trim();
      if (!uploadId) {
        throw new Error("Server did not return an upload session ID.");
      }
      serverUploadId = uploadId;

      if (controller.signal.aborted) {
        await abortServerUpload(appId, uploadId);
        throw new DOMException("Upload aborted", "AbortError");
      }

      activeUploadIdsRef.current[platform] = { appId, uploadId };

      const chunkSize =
        typeof initRes.data?.chunk_size === "number" && initRes.data.chunk_size > 0
          ? initRes.data.chunk_size
          : DEFAULT_CHUNK_SIZE_BYTES;
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
        if (controller.signal.aborted) {
          throw new DOMException("Upload aborted", "AbortError");
        }

        const start = chunkIndex * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const blob = file.slice(start, end);

        let attempt = 0;
        let uploaded = false;

        while (!uploaded) {
          setUploadProgress({
            phase: "uploading",
            uploadId,
            fileName: file.name,
            uploadedBytes: start,
            totalBytes: file.size,
            percent: Math.min(99, Math.round((start / file.size) * 100)),
            chunkIndex: chunkIndex + 1,
            totalChunks,
            statusText:
              attempt === 0
                ? `Uploading chunk ${chunkIndex + 1}/${totalChunks}...`
                : `Retrying chunk ${chunkIndex + 1}/${totalChunks} (${attempt}/${MAX_CHUNK_RETRIES})...`,
          });

          const formData = new FormData();
          formData.append("upload_id", uploadId);
          formData.append("chunk_index", String(chunkIndex));
          formData.append("chunk", blob, `${file.name}.part${chunkIndex}`);

          try {
            await api<UploadChunkResponse>(`/api/v1/platform/apps/${appId}/upload/chunk`, {
              method: "POST",
              body: formData,
              headers: {
                "X-Requested-With": "XMLHttpRequest",
              },
              signal: controller.signal,
            });
            uploaded = true;
          } catch (chunkErr) {
            if (isAbortError(chunkErr) || controller.signal.aborted) {
              throw chunkErr;
            }
            if (attempt < MAX_CHUNK_RETRIES && isTransientUploadError(chunkErr)) {
              attempt += 1;
              if (getHttpStatus(chunkErr) === 419) {
                await warmCsrf();
              }
              await sleepWithAbort(attempt * 700, controller.signal);
              continue;
            }
            throw chunkErr;
          }
        }

        setUploadProgress({
          phase: "uploading",
          uploadId,
          fileName: file.name,
          uploadedBytes: end,
          totalBytes: file.size,
          percent: Math.min(99, Math.round((end / file.size) * 100)),
          chunkIndex: chunkIndex + 1,
          totalChunks,
          statusText: `Uploading chunk ${chunkIndex + 1}/${totalChunks}...`,
        });
      }

      if (controller.signal.aborted) {
        throw new DOMException("Upload aborted", "AbortError");
      }

      setUploadProgress({
        phase: "finalizing",
        uploadId,
        fileName: file.name,
        uploadedBytes: file.size,
        totalBytes: file.size,
        percent: 99,
        chunkIndex: totalChunks,
        totalChunks,
        statusText: "Finalizing & verifying SHA-256...",
      });

      const currentPlatformState = configuredPlatformsRef.current.find(
        (c) => c.platform === platform,
      );
      const effectiveNotes =
        currentPlatformState?.release_notes.trim() || editReleaseNotesRef.current.trim();

      const completePayload: Record<string, string> = {
        upload_id: uploadId,
      };
      if (currentPlatformState?.latest_version.trim()) {
        completePayload.version = currentPlatformState.latest_version.trim();
      }
      if (currentPlatformState?.min_version.trim()) {
        completePayload.min_version = currentPlatformState.min_version.trim();
      }
      if (effectiveNotes) {
        completePayload.release_notes = effectiveNotes;
      }

      const completeRes = await api<UploadCompleteResponse>(
        `/api/v1/platform/apps/${appId}/upload/complete`,
        {
          method: "POST",
          body: JSON.stringify(completePayload),
          signal: controller.signal,
        },
      );

      const url = (completeRes?.data?.url || completeRes?.data?.download_url || "").trim();
      if (!url) {
        throw new Error("Server did not return a download URL for the uploaded installer.");
      }

      const fileName =
        (completeRes.data?.file_name || completeRes.data?.filename || "").trim() || file.name;
      const fileSizeBytes =
        typeof completeRes.data?.file_size_bytes === "number"
          ? completeRes.data.file_size_bytes
          : file.size;
      const formattedSize = completeRes.data?.size?.trim() || formatFileSize(fileSizeBytes);
      const sha256 = (completeRes.data?.sha256 ?? "").trim();

      delete uploadAbortRefs.current[platform];
      delete activeUploadIdsRef.current[platform];

      setConfiguredPlatforms((prev) =>
        prev.map((c) =>
          c.platform === platform
            ? {
                ...c,
                url,
                filename: fileName,
                size: formattedSize,
                file_size_bytes: fileSizeBytes,
                sha256,
                upload: null,
              }
            : c,
        ),
      );

      if (completeRes.data?.app) {
        const updatedApp = completeRes.data.app;
        setApps((prev) => prev.map((a) => (a.id === updatedApp.id ? updatedApp : a)));
        setSelectedApp((prev) => (prev && prev.id === updatedApp.id ? updatedApp : prev));
      }
      // Refresh parent list immediately so closing modal without Save never shows stale data
      void loadApps({ silent: true });

      notify.success(`Uploaded ${fileName} for ${PLATFORM_META[platform].label}`);
    } catch (err) {
      const wasAborted = isAbortError(err) || controller.signal.aborted;
      delete uploadAbortRefs.current[platform];
      delete activeUploadIdsRef.current[platform];
      setUploadProgress(null);

      if (!wasAborted) {
        if (serverUploadId) {
          void abortServerUpload(appId, serverUploadId);
        }
        const { message } = extractApiError(err, "Failed to upload installer file.");
        notify.error(message);
      }
    } finally {
      const input = fileInputRefs.current[platform];
      if (input) input.value = "";
    }
  }

  async function handleCopySha256(platform: PlatformType, sha: string) {
    const clean = sha.trim();
    if (!clean) return;
    try {
      await navigator.clipboard.writeText(clean);
      setCopiedShaPlatform(platform);
      notify.success("SHA-256 checksum copied");
      setTimeout(() => {
        setCopiedShaPlatform((prev) => (prev === platform ? null : prev));
      }, 2000);
    } catch {
      notify.error("Could not copy checksum to clipboard");
    }
  }

  const hasActiveUploads = useMemo(
    () => configuredPlatforms.some((c) => Boolean(c.upload)),
    [configuredPlatforms],
  );

  async function handleSaveApp() {
    if (!selectedApp || hasActiveUploads) return;

    // Validate manually entered SHA-256 values before saving
    for (const c of configuredPlatforms) {
      const sha = c.sha256.trim();
      if (sha.length > 0 && !SHA256_RE.test(sha)) {
        notify.error(
          `Invalid SHA-256 checksum for ${PLATFORM_META[c.platform].label}: must be 64 hexadecimal characters.`,
        );
        return;
      }
    }

    try {
      setSavingApp(true);
      await warmCsrf();

      const activePlatformsList = configuredPlatforms
        .filter((c) => c.enabled)
        .map((c) => c.platform);

      const downloadLinks: DownloadLink[] = configuredPlatforms
        .filter((c) => c.url.trim().length > 0 || c.store_url.trim().length > 0)
        .map((c) => ({
          platform: c.platform,
          url: c.url.trim(),
          ...(c.store_url.trim() ? { store_url: c.store_url.trim() } : {}),
          ...(c.size.trim() ? { size: c.size.trim() } : {}),
          ...(c.file_size_bytes ? { file_size_bytes: c.file_size_bytes } : {}),
          ...(c.filename.trim() ? { filename: c.filename.trim() } : {}),
          ...(c.sha256.trim() ? { sha256: c.sha256.trim().toLowerCase() } : {}),
          enabled: c.enabled,
        }));

      const inAppUpdates: InAppUpdate[] = configuredPlatforms
        .filter((c) => c.latest_version.trim().length > 0)
        .map((c) => {
          const latestVersion = c.latest_version.trim();
          const minVersion = c.min_version.trim();
          const rolloutPct = Number.isFinite(c.rollout_pct)
            ? Math.max(0, Math.min(100, Math.round(c.rollout_pct)))
            : 100;
          const effectiveNotes = c.release_notes.trim() || editReleaseNotes.trim();
          return {
            platform: c.platform,
            version: latestVersion,
            ...(minVersion ? { min_version: minVersion } : {}),
            force: c.force_update,
            force_update: c.force_update,
            rollout_pct: rolloutPct,
            enabled: c.enabled,
            notes: effectiveNotes,
            release_notes: effectiveNotes,
          };
        });

      const activeIconMeta = AVAILABLE_ICONS.find((i) => i.id === editIcon);

      await api(`/api/v1/platform/apps/${selectedApp.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editName.trim(),
          description: editDescription.trim(),
          is_active: editIsActive,
          sort_order: editSortOrder,
          icon: editIcon,
          color: activeIconMeta?.color || editColor,
          platforms: activePlatformsList,
          download_links: downloadLinks,
          in_app_updates: inAppUpdates,
        }),
      });

      notify.success("Application configuration saved successfully");
      setSelectedApp(null);
      await loadApps();
    } catch (err) {
      const { message } = extractApiError(err, "Failed to save application changes");
      notify.error(message);
    } finally {
      setSavingApp(false);
    }
  }

  async function handleDeleteApp(id: string) {
    const confirmed = await confirmAction({
      title: "Delete custom application?",
      message: "Are you sure you want to delete this custom application?",
      confirmLabel: "Delete",
      tone: "danger",
    });
    if (!confirmed) return;
    try {
      await api(`/api/v1/platform/apps/${id}`, {
        method: "DELETE",
      });
      notify.success("Application removed");
      closeManageModal();
      await loadApps();
    } catch {
      notify.error("Failed to delete application");
    }
  }

  async function handleAddCustomApp(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;

    try {
      await warmCsrf();
      const generatedKey = (newKey.trim() || newName)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

      const initialDownloads: DownloadLink[] = newUrl.trim()
        ? [{ platform: newPlatform, url: newUrl.trim(), size: "Installer Package", enabled: true }]
        : [];

      const initialUpdates: InAppUpdate[] = newVersion.trim()
        ? [
            {
              platform: newPlatform,
              version: newVersion.trim(),
              force: false,
              force_update: false,
              rollout_pct: 100,
              notes: "Initial release build",
            },
          ]
        : [];

      const newIconMeta = AVAILABLE_ICONS.find((i) => i.id === newIcon);

      await api("/api/v1/platform/apps", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          key: generatedKey,
          category: newCategory.trim() || "Custom POS",
          description: newDescription.trim() || "Retail store companion application",
          platforms: [newPlatform],
          download_links: initialDownloads,
          in_app_updates: initialUpdates,
          icon: newIcon,
          color: newIconMeta?.color || "#10b981",
          is_active: true,
        }),
      });

      notify.success(`Created custom app "${newName}"`);
      setIsAddModalOpen(false);
      setNewName("");
      setNewKey("");
      setNewDescription("");
      setNewUrl("");
      setNewVersion("");
      await loadApps();
    } catch (err) {
      const { message } = extractApiError(err, "Failed to create application");
      notify.error(message);
    }
  }

  const totalAppsCount = apps.length;
  const liveLinksCount = useMemo(() => {
    return apps.reduce((acc, a) => {
      const enabledLinks = (a.download_links || []).filter(
        (l) =>
          a.platforms.includes(l.platform) &&
          l.enabled !== false &&
          ((l.url && l.url.trim().length > 0) || (l.store_url && l.store_url.trim().length > 0)),
      );
      return acc + enabledLinks.length;
    }, 0);
  }, [apps]);
  const updatesReadyCount = useMemo(() => {
    return apps.reduce((acc, a) => {
      const enabledUpdates = (a.in_app_updates || []).filter(
        (u) => a.platforms.includes(u.platform) && Boolean(u.version?.trim()),
      );
      return acc + enabledUpdates.length;
    }, 0);
  }, [apps]);

  function getAppBadgeIcon(app: CompanionApp) {
    const iconId = app.icon || deriveIconFromApp(app);
    const meta = AVAILABLE_ICONS.find((i) => i.id === iconId) || AVAILABLE_ICONS[3];
    const Icon = meta.icon;
    const bgColor = app.color || meta.color;

    return (
      <div
        className="flex size-12 shrink-0 items-center justify-center rounded-[14px] shadow-sm text-white transition-all"
        style={{ backgroundColor: bgColor }}
      >
        <Icon className="size-6 text-white" strokeWidth={2} />
      </div>
    );
  }

  function getActiveModalIconMeta() {
    return AVAILABLE_ICONS.find((i) => i.id === editIcon) || AVAILABLE_ICONS[3];
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in duration-200">
      {/* Header */}
      <AdminPageHeader
        icon={Smartphone}
        iconClass="bg-indigo-600 text-white"
        title="Apps & updates"
        subtitle="Manage official desktop billing terminals, handheld Android apps, warehouse scanners, and OTA update manifests."
        pills={
          <>
            <span className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700">
              {totalAppsCount} apps
            </span>
            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              {liveLinksCount} installers live
            </span>
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={handleRestoreDefaults}
              disabled={restoring}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-[13px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`size-4 ${restoring ? "animate-spin" : ""}`} />
              <span>Restore standard apps</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13.5px] font-semibold text-accent-ink shadow-sm transition hover:opacity-95"
            >
              <Plus className="size-4" />
              <span>Add custom app</span>
            </button>
          </>
        }
      />

      {/* Inline Error Banner + Retry */}
      {loadError && (
        <ErrorStateBanner
          title="Could not load applications"
          message={loadError.message}
          code={loadError.code}
          requestId={loadError.requestId}
          onRetry={() => void loadApps()}
          retrying={refreshing}
        />
      )}

      {/* KPI Cards (3 across) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <AdminStatTile
          icon={Smartphone}
          iconClass="bg-indigo-50 text-indigo-600"
          label="Registered apps"
          value={totalAppsCount}
          hint="Active retail terminal builds"
        />
        <AdminStatTile
          icon={LinkIcon}
          iconClass="bg-emerald-50 text-emerald-600"
          label="Download links"
          value={liveLinksCount}
          hint="Live cross-platform installation binaries"
        />
        <AdminStatTile
          icon={ArrowUpCircle}
          iconClass="bg-amber-50 text-amber-600"
          label="Update channels"
          value={updatesReadyCount}
          hint="Active OTA in-app update manifests"
        />
      </div>

      {/* Grid of Apps */}
      {loading && apps.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-xs text-muted">
          <RefreshCw className="mx-auto mb-2 size-5 animate-spin text-accent" />
          Loading platform applications...
        </div>
      ) : apps.length === 0 && !loadError ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center text-xs text-muted">
          <Package className="mx-auto mb-2 size-6 opacity-60" />
          No applications configured yet. Add a custom app or restore standard apps.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {apps.map((app) => {
            const enabledUpdates = (app.in_app_updates || []).filter((u) =>
              app.platforms.includes(u.platform),
            );
            return (
              <div
                key={app.id}
                className={`flex flex-col justify-between rounded-2xl border bg-surface p-5 shadow-xs transition hover:border-accent/40 ${
                  app.is_active ? "border-line" : "border-line/60 opacity-75"
                }`}
              >
                <div className="space-y-4">
                  {/* Header with Colorful Icon */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3.5">
                      {getAppBadgeIcon(app)}
                      <div className="min-w-0">
                        <h3 className="truncate text-[14.5px] font-semibold text-ink">
                          {app.name}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                            {app.tag}
                          </span>
                          <span className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] text-muted">
                            {app.category}
                          </span>
                          {!app.is_active && (
                            <span className="inline-flex items-center rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                              Hidden
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Visibility Switch Toggle */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={app.is_active}
                      onClick={() => handleToggle(app)}
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                        app.is_active
                          ? "bg-emerald-600"
                          : "border-line bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                          app.is_active ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-muted">
                    {app.description}
                  </p>

                  {/* Enabled Platforms */}
                  <div className="space-y-2 border-t border-line/60 pt-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                      Active Platforms
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {app.platforms.length > 0 ? (
                        app.platforms.map((p) => {
                          const meta = PLATFORM_META[p] || PLATFORM_META.web;
                          const Icon = meta.icon;
                          return (
                            <span
                              key={p}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg px-2 py-1 text-[11px] font-medium capitalize text-ink"
                            >
                              <Icon className={`size-3.5 ${meta.color}`} />
                              <span>{meta.label}</span>
                            </span>
                          );
                        })
                      ) : (
                        <span className="text-[11px] text-muted">No enabled platforms</span>
                      )}
                    </div>
                  </div>

                  {/* In-App Update Versions */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
                      In-App Updates
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {enabledUpdates.length > 0 ? (
                        enabledUpdates.map((up) => (
                          <span
                            key={up.platform}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-semibold capitalize text-emerald-700 dark:text-emerald-300"
                          >
                            {up.platform} · {up.version}
                            {typeof up.rollout_pct === "number" && up.rollout_pct < 100
                              ? ` (${up.rollout_pct}%)`
                              : ""}
                            {up.force || up.force_update ? " · Force" : ""}
                          </span>
                        ))
                      ) : (
                        <span className="flex items-center gap-1 text-[11px] text-muted">
                          <AlertCircle className="size-3 text-amber-500" /> No update versions
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Manage Application Action */}
                <div className="mt-4 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => openManage(app)}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-surface text-xs font-semibold text-ink shadow-2xs transition-colors hover:bg-bg"
                  >
                    <Settings2 className="size-3.5 text-muted" />
                    <span>Manage Application</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MANAGE APPLICATION MODAL */}
      {selectedApp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-xs sm:p-6">
          <div className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-line bg-surface px-6 py-4">
              <div className="flex items-center gap-3.5">
                {(() => {
                  const activeMeta = getActiveModalIconMeta();
                  const ActiveComp = activeMeta.icon;
                  return (
                    <div
                      className="flex size-12 shrink-0 items-center justify-center rounded-[14px] text-white shadow-sm transition-all"
                      style={{ backgroundColor: activeMeta.color }}
                    >
                      <ActiveComp className="size-6 text-white" strokeWidth={2} />
                    </div>
                  );
                })()}
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-ink">
                      {editName || selectedApp.name}
                    </h2>
                    <span className="inline-flex items-center rounded-md bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                      {selectedApp.tag}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[10.5px] text-muted">
                      <Lock className="size-2.5 text-muted" />
                      {editSystemId || selectedApp.key}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Chunked binary distribution, store links, SHA-256 verification &amp; OTA rollout controls
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeManageModal}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-bg hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 space-y-6 overflow-y-auto p-6 text-xs">
              {/* SECTION 1: BASICS */}
              <div className="space-y-4 rounded-xl border border-line bg-bg/40 p-5">
                <div className="flex items-center justify-between border-b border-line/60 pb-3">
                  <div className="flex items-center gap-2">
                    <Smartphone className="size-4 text-accent" />
                    <div>
                      <h3 className="text-[13.5px] font-semibold text-ink">Basics</h3>
                      <p className="text-[11.5px] text-muted">
                        Name, visibility, and how this card appears to tenants.
                      </p>
                    </div>
                  </div>

                  {/* Show to Stores Toggle */}
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-medium text-ink">Show to stores</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editIsActive}
                      onClick={() => setEditIsActive((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                        editIsActive ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block size-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                          editIsActive ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* 2-Column Inputs: System ID & Sort Order */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                      System ID
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-2.5 size-3.5 text-muted" />
                      <input
                        type="text"
                        value={editSystemId}
                        disabled
                        className="w-full cursor-not-allowed rounded-xl border border-line bg-surface/50 py-2 pl-8 pr-3 font-mono text-xs text-muted outline-none"
                      />
                    </div>
                    <span className="mt-1 block text-[10.5px] text-muted">
                      Used by native apps and APIs. This ID cannot be renamed.
                    </span>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                      Sort order
                    </label>
                    <input
                      type="number"
                      value={editSortOrder}
                      onChange={(e) => setEditSortOrder(Number(e.target.value) || 0)}
                      className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium outline-none focus:border-accent"
                    />
                  </div>
                </div>

                {/* App Name */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                    App name
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium outline-none focus:border-accent"
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium leading-relaxed outline-none focus:border-accent"
                  />
                </div>

                {/* Icon Selector */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                    Icon
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {AVAILABLE_ICONS.map((item) => {
                      const Icon = item.icon;
                      const isSelected = editIcon === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setEditIcon(item.id);
                            setEditColor(item.color);
                          }}
                          className={`flex size-10 cursor-pointer items-center justify-center rounded-xl border transition-all ${
                            isSelected
                              ? "border-transparent text-white shadow-xs"
                              : "border-line bg-surface text-muted hover:border-slate-400 hover:text-ink"
                          }`}
                          style={
                            isSelected
                              ? { backgroundColor: item.color, borderColor: item.color }
                              : {}
                          }
                          title={item.label}
                        >
                          <Icon className="size-5" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* SECTION 2: DEFAULT RELEASE NOTES */}
              <div className="space-y-4 rounded-xl border border-line bg-bg/40 p-5">
                <div className="flex items-center gap-2 border-b border-line/60 pb-3">
                  <RefreshCw className="size-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">In-app updates</h3>
                    <p className="text-[11.5px] text-muted">
                      Configure versions, rollout %, force update, and OS-specific release notes on each platform card below. Default notes below apply when a platform&apos;s notes are left blank.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                    Default release notes (fallback)
                  </label>
                  <textarea
                    rows={2}
                    value={editReleaseNotes}
                    onChange={(e) => setEditReleaseNotes(e.target.value)}
                    placeholder="Enter default patch notes, security updates, or bug fixes..."
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium leading-relaxed outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* SECTION 3: CONFIGURED PLATFORMS */}
              <div className="space-y-4">
                {/* Platform Quick-Adders Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {(Object.keys(PLATFORM_META) as PlatformType[]).map((p) => {
                    const meta = PLATFORM_META[p];
                    const Icon = meta.icon;
                    const existing = configuredPlatforms.find((c) => c.platform === p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => addPlatform(p)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          existing?.enabled
                            ? "border-accent/40 bg-accent-soft text-accent"
                            : existing
                              ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                              : "border-line bg-surface text-ink hover:bg-bg"
                        }`}
                      >
                        <Icon className={`size-3.5 ${meta.color}`} />
                        <span>
                          {existing
                            ? existing.enabled
                              ? `✓ ${meta.label}`
                              : `${meta.label} (Disabled)`
                            : `+ Add ${meta.label}`}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 2-Column Grid of Configured Platform Cards */}
                <div className="grid gap-5 md:grid-cols-2">
                  {configuredPlatforms.map((c) => {
                    const meta = PLATFORM_META[c.platform] || PLATFORM_META.web;
                    const rules = PLATFORM_UPLOAD_RULES[c.platform];
                    const PlatformIcon = meta.icon;
                    const isDragging = draggingPlatform === c.platform;
                    const trimmedSha = c.sha256.trim();
                    const shaStatus =
                      trimmedSha.length === 0
                        ? "empty"
                        : SHA256_RE.test(trimmedSha)
                          ? "valid"
                          : "invalid";

                    return (
                      <div
                        key={c.platform}
                        className={`flex flex-col justify-between rounded-2xl border p-4 shadow-xs transition-all sm:p-5 ${
                          c.enabled
                            ? "border-line bg-surface"
                            : "border-amber-500/30 bg-surface/70"
                        }`}
                      >
                        <div className="space-y-4">
                          {/* Platform Card Header */}
                          <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-3">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`grid size-8 place-items-center rounded-lg border ${meta.badgeBg}`}
                              >
                                <PlatformIcon className="size-4" />
                              </span>
                              <div>
                                <h4 className="text-sm font-semibold text-ink">{meta.label}</h4>
                                <p className="text-[10px] text-muted">
                                  Accepts {rules.extensions.join(", ")} · up to 512 MB
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {c.enabled ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  <span className="size-1.5 rounded-full bg-emerald-500" />
                                  Live
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                                  <EyeOff className="size-2.5" />
                                  Disabled
                                </span>
                              )}
                              {c.url ? (
                                <span className="inline-flex items-center rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                  {isUploadedAssetPath(c.url) ? "Hosted binary" : "External URL"}
                                </span>
                              ) : c.store_url ? (
                                <span className="inline-flex items-center rounded-full border border-indigo-500/20 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                  Store listing
                                </span>
                              ) : null}
                            </div>
                          </div>

                          {/* File Dropzone / Chunked Binary Uploader */}
                          <div>
                            <input
                              type="file"
                              accept={rules.accept}
                              ref={(el) => {
                                fileInputRefs.current[c.platform] = el;
                              }}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleFileUpload(c.platform, file);
                              }}
                              className="hidden"
                            />

                            {c.upload ? (
                              <div className="space-y-2.5 rounded-xl border border-accent/35 bg-accent-soft/40 p-4">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="truncate font-mono text-xs font-semibold text-ink">
                                      {c.upload.fileName}
                                    </p>
                                    <p className="mt-0.5 text-[11px] font-medium text-accent">
                                      {c.upload.statusText}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void handleCancelUpload(c.platform)}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-rose-500/30 bg-surface px-2.5 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                  >
                                    <X className="size-3" />
                                    <span>Cancel</span>
                                  </button>
                                </div>

                                {/* Progress Bar */}
                                <div className="h-2 w-full overflow-hidden rounded-full bg-bg">
                                  <div
                                    className="h-full rounded-full bg-accent transition-all duration-200"
                                    style={{ width: `${Math.max(2, c.upload.percent)}%` }}
                                  />
                                </div>

                                <div className="flex items-center justify-between text-[11px] font-mono text-muted">
                                  <span>
                                    {formatTransferProgress(
                                      c.upload.uploadedBytes,
                                      c.upload.totalBytes,
                                    )}
                                  </span>
                                  <span className="font-semibold text-ink">
                                    {c.upload.percent}%
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <div
                                role="button"
                                tabIndex={0}
                                onClick={() => fileInputRefs.current[c.platform]?.click()}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    fileInputRefs.current[c.platform]?.click();
                                  }
                                }}
                                onDragEnter={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  dragDepthRefs.current[c.platform] =
                                    (dragDepthRefs.current[c.platform] || 0) + 1;
                                  setDraggingPlatform(c.platform);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  e.dataTransfer.dropEffect = "copy";
                                }}
                                onDragLeave={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const next = Math.max(
                                    0,
                                    (dragDepthRefs.current[c.platform] || 1) - 1,
                                  );
                                  dragDepthRefs.current[c.platform] = next;
                                  if (next === 0) {
                                    setDraggingPlatform((prev) =>
                                      prev === c.platform ? null : prev,
                                    );
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  dragDepthRefs.current[c.platform] = 0;
                                  setDraggingPlatform((prev) =>
                                    prev === c.platform ? null : prev,
                                  );
                                  const droppedFile = e.dataTransfer.files?.[0];
                                  if (droppedFile) {
                                    void handleFileUpload(c.platform, droppedFile);
                                  }
                                }}
                                className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed p-4 text-center transition ${
                                  isDragging
                                    ? "scale-[1.01] border-accent bg-accent-soft/60 ring-2 ring-accent/25"
                                    : "border-emerald-500/40 bg-emerald-500/5 hover:border-emerald-500 hover:bg-emerald-500/10"
                                }`}
                              >
                                <div
                                  className={`mb-1.5 flex size-9 items-center justify-center rounded-lg ${
                                    isDragging
                                      ? "bg-accent text-accent-ink"
                                      : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                  }`}
                                >
                                  {isDragging ? (
                                    <Upload className="size-5" />
                                  ) : (
                                    <FileText className="size-5" />
                                  )}
                                </div>
                                <p className="max-w-[280px] truncate font-mono text-xs font-semibold text-ink">
                                  {isDragging
                                    ? `Drop ${meta.label} installer here`
                                    : c.filename ||
                                      (c.url
                                        ? `${selectedApp.key}-${c.platform}-setup`
                                        : "No installer uploaded yet")}
                                </p>
                                <p className="mt-1 text-[11px] font-medium text-accent group-hover:underline">
                                  {isDragging
                                    ? "Release to start chunked upload"
                                    : c.url
                                      ? "Drop installer or click to replace"
                                      : "Drop installer or click to upload"}
                                </p>
                                {c.size && !isDragging && (
                                  <span className="mt-0.5 text-[10px] text-muted">{c.size}</span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Direct URL / Download Path Input */}
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-muted">
                              Direct download URL
                            </label>
                            <input
                              type="text"
                              placeholder="https://... or upload an installer above"
                              value={c.url}
                              onChange={(e) => {
                                const nextUrl = e.target.value;
                                setConfiguredPlatforms((prev) =>
                                  prev.map((item) => {
                                    if (item.platform !== c.platform) return item;
                                    // Clear auto-generated upload hash if replacing an uploaded path with a different URL
                                    const shouldResetUploadedSha =
                                      isUploadedAssetPath(item.url) && nextUrl !== item.url;
                                    return {
                                      ...item,
                                      url: nextUrl,
                                      sha256: shouldResetUploadedSha ? "" : item.sha256,
                                    };
                                  }),
                                );
                              }}
                              className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent"
                            />
                          </div>

                          {/* Store Fallback URL */}
                          <div>
                            <label className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-muted">
                              <Store className="size-3" />
                              <span>Store listing URL (optional)</span>
                            </label>
                            <input
                              type="url"
                              placeholder={rules.storePlaceholder}
                              value={c.store_url}
                              onChange={(e) =>
                                updatePlatformField(c.platform, "store_url", e.target.value)
                              }
                              className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs text-ink outline-none placeholder:text-muted/70 focus:border-accent"
                            />
                          </div>

                          {/* Editable SHA-256 Checksum + Validation + Copy */}
                          <div>
                            <div className="mb-1 flex items-center justify-between gap-2">
                              <label className="flex items-center gap-1 text-[11px] font-semibold text-muted">
                                <ShieldCheck className="size-3" />
                                <span>SHA-256 checksum</span>
                              </label>
                              {shaStatus === "valid" ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                  <Check className="size-2.5" />
                                  Valid 64-hex
                                </span>
                              ) : shaStatus === "invalid" ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-400">
                                  <AlertCircle className="size-2.5" />
                                  Need 64 hex chars
                                </span>
                              ) : (
                                <span className="text-[10px] text-muted">Auto on upload</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                spellCheck={false}
                                value={c.sha256}
                                onChange={(e) =>
                                  updatePlatformField(c.platform, "sha256", e.target.value)
                                }
                                placeholder="64-char hex digest (required for Windows external URLs)"
                                className={`min-w-0 flex-1 rounded-xl border bg-bg px-3 py-1.5 font-mono text-[11px] text-ink outline-none placeholder:text-muted/70 ${
                                  shaStatus === "invalid"
                                    ? "border-rose-400 focus:border-rose-500"
                                    : "border-line focus:border-accent"
                                }`}
                              />
                              <button
                                type="button"
                                disabled={!trimmedSha}
                                onClick={() => void handleCopySha256(c.platform, c.sha256)}
                                title="Copy SHA-256 checksum"
                                className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-2.5 text-muted transition hover:bg-bg hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                {copiedShaPlatform === c.platform ? (
                                  <Check className="size-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="size-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Version Controls */}
                          <div className="grid grid-cols-2 gap-3 border-t border-line/60 pt-3">
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-muted">
                                Latest version
                              </label>
                              <input
                                type="text"
                                value={c.latest_version}
                                onChange={(e) =>
                                  updatePlatformField(c.platform, "latest_version", e.target.value)
                                }
                                placeholder="e.g. 1.2.0"
                                className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs font-semibold text-ink outline-none focus:border-accent"
                              />
                              <span className="mt-1 block text-[10px] leading-tight text-muted">
                                Soft update target. Leave blank to skip prompts.
                              </span>
                            </div>

                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-muted">
                                Minimum version
                              </label>
                              <input
                                type="text"
                                value={c.min_version}
                                onChange={(e) =>
                                  updatePlatformField(c.platform, "min_version", e.target.value)
                                }
                                placeholder="Optional (e.g. 1.0.0)"
                                className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 font-mono text-xs font-semibold text-ink outline-none focus:border-accent"
                              />
                              <span className="mt-1 block text-[10px] leading-tight text-muted">
                                Auto-enforces update below this version.
                              </span>
                            </div>
                          </div>

                          {/* Rollout Percentage & Force Update */}
                          <div className="space-y-3 rounded-xl border border-line/70 bg-bg/50 p-3">
                            <div>
                              <div className="mb-1 flex items-center justify-between">
                                <label className="text-[11px] font-semibold text-muted">
                                  Staged rollout
                                </label>
                                <span className="font-mono text-[11px] font-semibold text-ink">
                                  {c.rollout_pct}%
                                  {c.rollout_pct === 0 ? " (Paused)" : ""}
                                </span>
                              </div>
                              <div className="flex items-center gap-2.5">
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  step={5}
                                  value={c.rollout_pct}
                                  onChange={(e) =>
                                    updatePlatformField(
                                      c.platform,
                                      "rollout_pct",
                                      Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                                    )
                                  }
                                  className="h-1.5 flex-1 cursor-pointer accent-accent"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={c.rollout_pct}
                                  onChange={(e) => {
                                    const val = Math.max(
                                      0,
                                      Math.min(100, Math.round(Number(e.target.value) || 0)),
                                    );
                                    updatePlatformField(c.platform, "rollout_pct", val);
                                  }}
                                  className="w-16 rounded-lg border border-line bg-surface px-2 py-1 text-right font-mono text-[11px] font-semibold text-ink outline-none focus:border-accent"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2.5">
                              <div>
                                <p className="text-[11.5px] font-semibold text-ink">Force update</p>
                                <p className="text-[10px] text-muted">
                                  Block app usage until updated to latest version.
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={c.force_update}
                                onClick={() =>
                                  updatePlatformField(c.platform, "force_update", !c.force_update)
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                                  c.force_update
                                    ? "bg-rose-600"
                                    : "bg-slate-300 dark:bg-slate-700"
                                }`}
                              >
                                <span
                                  className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                    c.force_update ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          {/* Per-Platform Release Notes */}
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-muted">
                              {meta.label} release notes
                            </label>
                            <textarea
                              rows={2}
                              value={c.release_notes}
                              onChange={(e) =>
                                updatePlatformField(c.platform, "release_notes", e.target.value)
                              }
                              placeholder="Optional OS-specific notes (leave blank to use default notes above)"
                              className="w-full rounded-xl border border-line bg-bg px-3 py-1.5 text-xs leading-relaxed text-ink outline-none placeholder:text-muted/70 focus:border-accent"
                            />
                          </div>

                          {/* Enabled Switch Toggle */}
                          <div className="space-y-2 border-t border-line/60 pt-3">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-semibold text-ink">Enabled</p>
                                <p className="text-[10.5px] text-muted">
                                  Publish this platform to tenant downloads &amp; OTA updates.
                                </p>
                              </div>

                              <button
                                type="button"
                                role="switch"
                                aria-checked={c.enabled}
                                onClick={() =>
                                  updatePlatformField(c.platform, "enabled", !c.enabled)
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                                  c.enabled ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                                }`}
                              >
                                <span
                                  className={`pointer-events-none inline-block size-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                    c.enabled ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </button>
                            </div>

                            {!c.enabled && (
                              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[10.5px] text-amber-800 dark:text-amber-200">
                                <EyeOff className="mt-0.5 size-3.5 shrink-0" />
                                <span>
                                  Hidden from tenant downloads &amp; OTA update checks. All installer settings are preserved.
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Card Bottom Actions */}
                        <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-3">
                          <button
                            type="button"
                            disabled={Boolean(c.upload)}
                            onClick={() => {
                              setConfiguredPlatforms((prev) =>
                                prev.map((item) =>
                                  item.platform === c.platform
                                    ? {
                                        ...item,
                                        url: "",
                                        filename: "",
                                        size: "",
                                        file_size_bytes: null,
                                        sha256: "",
                                      }
                                    : item,
                                ),
                              );
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 className="size-3" />
                            <span>Clear file</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => removePlatform(c.platform)}
                            className="cursor-pointer text-[11px] font-medium text-muted hover:text-ink"
                          >
                            Remove platform
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Modal Bottom Bar */}
            <div className="flex items-center justify-between border-t border-line bg-bg/60 px-6 py-4">
              <div>
                {selectedApp.tag === "Custom" ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteApp(selectedApp.id)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-rose-500/20 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-500/20"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Delete Application</span>
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={closeManageModal}
                  className="cursor-pointer rounded-xl border border-line bg-surface px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-bg"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveApp}
                  disabled={savingApp || hasActiveUploads}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 py-2 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingApp ? (
                    <>
                      <RefreshCw className="size-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : hasActiveUploads ? (
                    <>
                      <RefreshCw className="size-3.5 animate-spin" />
                      <span>Uploading...</span>
                    </>
                  ) : (
                    <span>Save changes</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD CUSTOM APP MODAL */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div className="flex items-center gap-2">
                <Plus className="size-5 text-accent" />
                <h3 className="text-sm font-semibold text-ink">Register Custom Application</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="rounded-lg p-1 text-muted hover:text-ink"
              >
                <X className="size-5" />
              </button>
            </div>

            <form onSubmit={handleAddCustomApp} className="space-y-4 overflow-y-auto p-6 text-[13px]">
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                  Application name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Store Display System (SDS)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] outline-none focus:border-accent"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                    System key
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. selfx-sds"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 font-mono text-[13.5px] outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-slate-700">
                    Category tag
                  </label>
                  <input
                    type="text"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-muted">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Packing & order display screen for retail stores..."
                  className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-muted">
                  App Icon
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {AVAILABLE_ICONS.map((item) => {
                    const Icon = item.icon;
                    const isSelected = newIcon === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setNewIcon(item.id)}
                        className={`flex size-10 cursor-pointer items-center justify-center rounded-xl border transition-all ${
                          isSelected
                            ? "border-transparent text-white shadow-xs"
                            : "border-line bg-surface text-muted hover:border-slate-400 hover:text-ink"
                        }`}
                        style={
                          isSelected
                            ? { backgroundColor: item.color, borderColor: item.color }
                            : {}
                        }
                        title={item.label}
                      >
                        <Icon className="size-5" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="border-t border-line/60 pt-3">
                <span className="mb-2 block text-[11px] font-semibold text-muted">
                  Initial Platform &amp; Installer Package
                </span>
                <div className="grid gap-3 sm:grid-cols-2">
                  <select
                    value={newPlatform}
                    onChange={(e) => setNewPlatform(e.target.value as PlatformType)}
                    className="rounded-xl border border-line bg-surface px-3 py-2 text-xs outline-none"
                  >
                    <option value="windows">Windows (.exe / .msi / .msix)</option>
                    <option value="android">Android (.apk / .aab)</option>
                    <option value="ios">iOS (.ipa)</option>
                    <option value="macos">macOS (.dmg / .pkg)</option>
                    <option value="linux">Linux (.AppImage / .deb / .rpm)</option>
                    <option value="web">Web PWA (.zip)</option>
                  </select>

                  <input
                    type="text"
                    placeholder="Initial Version (optional, e.g. 1.0.0)"
                    value={newVersion}
                    onChange={(e) => setNewVersion(e.target.value)}
                    className="rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs outline-none"
                  />
                </div>

                <div className="mt-2">
                  <input
                    type="text"
                    placeholder="https://... or /api/v1/public/asset/storage/app-downloads/..."
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="cursor-pointer rounded-xl border border-line px-4 py-2 text-xs font-semibold text-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="cursor-pointer rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95"
                >
                  Create Application
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { Button, PageHeader, useToast } from "@selfx/ui";
import {
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Lock,
  Palette,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Tablet,
  Trash2,
  Unlink,
  Unlock,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  TerminalHealthBadge,
  TerminalHealthInspectorButton,
  TerminalHealthModal,
  formatCardConnectionSubtext,
  resolveHealthStatus,
  type TerminalHealthStatus,
} from "../components/terminal-health-modal";

type KioskTerminal = {
  id: string;
  terminal_id: string;
  store_id: string;
  branch_id: string;
  name: string;
  code: string;
  kind: "kiosk" | "pos";
  status: string;
  has_pin: boolean;
  is_paired: boolean;
  health_status?: TerminalHealthStatus | null;
  paired_at?: string | null;
  last_seen_at?: string | null;
  disconnected_at?: string | null;
  disconnected_from?: string | null;
  disconnected_by?: string | null;
  disconnected_by_name?: string | null;
  device_name?: string | null;
  device_platform?: string | null;
  platform?: string | null;
  app_version?: string | null;
  last_ip?: string | null;
  ip_address?: string | null;
  printer_online?: boolean | null;
  printer_status?: string | null;
  pairing_code?: string | null;
  pairing_expires_at?: string | null;
  kiosk_url?: string | null;
  customer_display_url?: string | null;
  receipt_printer_id?: string | null;
  receipt_printer?: {
    id: string;
    name: string;
    transport?: string;
    status?: string;
  } | null;
};

type KioskPrinterOption = {
  id: string;
  name: string;
  transport?: string;
  status?: string;
  is_active?: boolean;
  is_default?: boolean;
};

type KioskPrintingSettings = {
  auto_print_kiosk_slip: boolean;
  print_validation_qr: boolean;
  qr_size: "S" | "M" | "L";
  print_queue_token_banner: boolean;
  print_itemized_lines: boolean;
  kiosk_slip_copies: number;
  kiosk_slip_instruction: string;
  auto_print_counter_handover_receipt: boolean;
  counter_receipt_copies: number;
  print_serving_checklist: boolean;
  single_use_qr_redemption: boolean;
  require_paid_status_on_scan: boolean;
  open_drawer_on_unpaid_scan: boolean;
  counter_stamp_text: string;
};

type KioskSettings = {
  enabled: boolean;
  welcome_title: string;
  welcome_subtitle: string;
  banner_url: string;
  show_menu_banner?: boolean;
  screensaver_urls: string[];
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  layout_columns: "2" | "3" | "4";
  show_product_images: boolean;
  show_stock_badges: boolean;
  show_sku_barcode: boolean;
  enable_barcode_scanner: boolean;
  enable_upsell_recommendations: boolean;
  require_customer_phone: boolean;
  require_customer_name: boolean;
  allow_guest_checkout: boolean;
  allow_promo_code: boolean;
  payment_modes: {
    upi_qr: boolean;
    card_tap: boolean;
    pay_at_counter: false;
  };
  default_language: string;
  supported_languages: string[];
  allow_language_switcher: boolean;
  tax_display_mode: "inclusive" | "exclusive" | "breakdown";
  carry_bag_fee_paise: number;
  idle_timeout_seconds: number;
  sound_effects: boolean;
  require_pin_for_settings: boolean;
  printing: KioskPrintingSettings;
};

type TerminalStats = {
  total: number;
  paired: number;
  unpaired: number;
  with_pin: number;
  store_id: string;
  branch_id: string;
  branch_name: string;
  branch_code: string;
};

type ThemePreset = {
  id: string;
  name: string;
  primary: string;
  secondary: string;
};

const DEFAULT_PRIMARY_COLOR = "#EA580C";
const DEFAULT_SECONDARY_COLOR = "#16A34A";

const KIOSK_THEME_PRESETS: ThemePreset[] = [
  {
    id: "burnt-orange",
    name: "Default Burnt Orange + Emerald",
    primary: "#EA580C",
    secondary: "#16A34A",
  },
  {
    id: "royal-indigo",
    name: "Royal Indigo + Emerald",
    primary: "#4F46E5",
    secondary: "#10B981",
  },
  {
    id: "ocean-blue",
    name: "Ocean Blue + Teal",
    primary: "#0284C7",
    secondary: "#0D9488",
  },
  {
    id: "crimson-red",
    name: "Crimson Red + Amber",
    primary: "#DC2626",
    secondary: "#D97706",
  },
  {
    id: "forest-green",
    name: "Forest Green + Gold",
    primary: "#15803D",
    secondary: "#CA8A04",
  },
];

const DEFAULT_KIOSK_SETTINGS: KioskSettings = {
  enabled: true,
  welcome_title: "Self-Ordering Kiosk",
  welcome_subtitle:
    "Tap anywhere to browse items, pay instantly, and collect at the counter.",
  banner_url:
    "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1400&q=80",
  show_menu_banner: false,
  screensaver_urls: [
    "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=900&q=80",
    "https://images.unsplash.com/photo-1604719312566-8912e9227c6a?auto=format&fit=crop&w=900&q=80",
    "https://images.unsplash.com/photo-1578916171728-46686eac8d58?auto=format&fit=crop&w=900&q=80",
  ],
  primary_color: DEFAULT_PRIMARY_COLOR,
  secondary_color: DEFAULT_SECONDARY_COLOR,
  accent_color: DEFAULT_PRIMARY_COLOR,
  layout_columns: "3",
  show_product_images: true,
  show_stock_badges: true,
  show_sku_barcode: true,
  enable_barcode_scanner: true,
  enable_upsell_recommendations: true,
  require_customer_phone: false,
  require_customer_name: false,
  allow_guest_checkout: true,
  allow_promo_code: false,
  payment_modes: {
    upi_qr: true,
    card_tap: true,
    pay_at_counter: false,
  },
  default_language: "en",
  supported_languages: ["en", "hi", "te"],
  allow_language_switcher: true,
  tax_display_mode: "inclusive",
  carry_bag_fee_paise: 0,
  idle_timeout_seconds: 90,
  sound_effects: true,
  require_pin_for_settings: true,
  printing: {
    auto_print_kiosk_slip: true,
    print_validation_qr: true,
    qr_size: "L",
    print_queue_token_banner: true,
    print_itemized_lines: true,
    kiosk_slip_copies: 1,
    kiosk_slip_instruction:
      "Scan this QR slip at the counter to validate & collect your items.",
    auto_print_counter_handover_receipt: true,
    counter_receipt_copies: 1,
    print_serving_checklist: true,
    single_use_qr_redemption: true,
    require_paid_status_on_scan: true,
    open_drawer_on_unpaid_scan: true,
    counter_stamp_text: "QR VERIFIED AT COUNTER — READY FOR HANDOVER",
  },
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function normalizeHex(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return HEX_COLOR_RE.test(withHash) ? withHash.toUpperCase() : fallback;
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

type NavSectionId = "terminals" | "settings" | "theme" | "printing" | "media";

export default function KiosksPage() {
  const { showToast } = useToast();
  const [kiosks, setKiosks] = useState<KioskTerminal[]>([]);
  const [settings, setSettings] = useState<KioskSettings>(DEFAULT_KIOSK_SETTINGS);
  const [primaryHexInput, setPrimaryHexInput] = useState(DEFAULT_PRIMARY_COLOR);
  const [secondaryHexInput, setSecondaryHexInput] = useState(DEFAULT_SECONDARY_COLOR);
  const [stats, setStats] = useState<TerminalStats>({
    total: 0,
    paired: 0,
    unpaired: 0,
    with_pin: 0,
    store_id: "",
    branch_id: "",
    branch_name: "Active Branch",
    branch_code: "MAIN",
  });
  const [activeStoreId, setActiveStoreId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<NavSectionId>("terminals");

  // Modals
  const [openAddModal, setOpenAddModal] = useState(false);
  const [openEditModal, setOpenEditModal] = useState(false);
  const [openPairModal, setOpenPairModal] = useState(false);
  const [openPinModal, setOpenPinModal] = useState(false);
  const [unpairTarget, setUnpairTarget] = useState<KioskTerminal | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<KioskTerminal | null>(null);
  const [selectedKiosk, setSelectedKiosk] = useState<KioskTerminal | null>(null);
  const [healthTarget, setHealthTarget] = useState<KioskTerminal | null>(null);

  // Modal Form States
  const [printers, setPrinters] = useState<KioskPrinterOption[]>([]);
  const [kioskName, setKioskName] = useState("");
  const [kioskCode, setKioskCode] = useState("");
  const [kioskPin, setKioskPin] = useState("");
  const [kioskStatus, setKioskStatus] = useState<"active" | "inactive">("active");
  const [kioskReceiptPrinterId, setKioskReceiptPrinterId] = useState("");
  const [pairMode, setPairMode] = useState<"enter_code" | "generate_code">("enter_code");
  const [pairingInputCode, setPairingInputCode] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [generatedPin, setGeneratedPin] = useState<string | null>(null);
  const [modalSaving, setModalSaving] = useState(false);
  const [screensaverUrl, setNewScreensaverUrl] = useState("");

  const loadKiosks = useCallback(async () => {
    setLoading(true);
    try {
      const storesRes = await fetch("/api/v1/stores", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!storesRes.ok) return;
      const storesBody = await storesRes.json();
      const branchId =
        storesBody.data?.stats?.active_location_id || storesBody.data?.stores?.[0]?.id;
      if (!branchId) return;
      setActiveStoreId(branchId);

      const [res, prnRes] = await Promise.all([
        fetch(`/api/v1/stores/${branchId}/terminals?kind=kiosk`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/printers?store_id=${encodeURIComponent(branchId)}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }).catch(() => null),
      ]);
      if (prnRes?.ok) {
        const prnBody = (await prnRes.json().catch(() => null)) as { data?: KioskPrinterOption[] } | null;
        setPrinters(Array.isArray(prnBody?.data) ? prnBody.data : []);
      }
      if (res.ok) {
        const body = await res.json();
        const rows: KioskTerminal[] = body.data?.kiosks ?? body.data?.terminals ?? [];
        setKiosks(rows);
        if (body.data?.kiosk_settings) {
          const ks = body.data.kiosk_settings;
          const resolvedPrimary = normalizeHex(
            ks.primary_color ?? ks.accent_color,
            DEFAULT_PRIMARY_COLOR,
          );
          const resolvedSecondary = normalizeHex(
            ks.secondary_color,
            DEFAULT_SECONDARY_COLOR,
          );
          const rawTaxMode = String(ks.tax_display_mode ?? "inclusive").toLowerCase();
          const taxDisplayMode: KioskSettings["tax_display_mode"] =
            rawTaxMode === "exclusive" || rawTaxMode === "breakdown"
              ? rawTaxMode
              : "inclusive";
          const rawCols = String(ks.layout_columns ?? "3");
          const layoutColumns: KioskSettings["layout_columns"] =
            rawCols === "2" || rawCols === "4" ? rawCols : "3";

          const merged: KioskSettings = {
            ...DEFAULT_KIOSK_SETTINGS,
            ...ks,
            primary_color: resolvedPrimary,
            accent_color: resolvedPrimary,
            secondary_color: resolvedSecondary,
            layout_columns: layoutColumns,
            tax_display_mode: taxDisplayMode,
            show_menu_banner: ks.show_menu_banner === true,
            allow_promo_code: ks.allow_promo_code === true,
            payment_modes: {
              upi_qr: ks.payment_modes?.upi_qr !== false,
              card_tap: ks.payment_modes?.card_tap !== false,
              pay_at_counter: false,
            },
            printing: {
              ...DEFAULT_KIOSK_SETTINGS.printing,
              ...(ks.printing ?? {}),
            },
          };
          setSettings(merged);
          setPrimaryHexInput(resolvedPrimary);
          setSecondaryHexInput(resolvedSecondary);
        }
        if (body.data?.stats) {
          setStats(body.data.stats);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKiosks();
  }, [loadKiosks]);

  function applyThemeColors(primary: string, secondary: string) {
    const cleanPrimary = normalizeHex(primary, DEFAULT_PRIMARY_COLOR);
    const cleanSecondary = normalizeHex(secondary, DEFAULT_SECONDARY_COLOR);
    setPrimaryHexInput(cleanPrimary);
    setSecondaryHexInput(cleanSecondary);
    setSettings((s) => ({
      ...s,
      primary_color: cleanPrimary,
      accent_color: cleanPrimary,
      secondary_color: cleanSecondary,
    }));
  }

  function handlePrimaryHexChange(raw: string) {
    const formatted = raw.startsWith("#") ? raw.slice(0, 7) : `#${raw}`.slice(0, 7);
    setPrimaryHexInput(formatted.toUpperCase());
    if (HEX_COLOR_RE.test(formatted)) {
      const upper = formatted.toUpperCase();
      setSettings((s) => ({ ...s, primary_color: upper, accent_color: upper }));
    }
  }

  function handleSecondaryHexChange(raw: string) {
    const formatted = raw.startsWith("#") ? raw.slice(0, 7) : `#${raw}`.slice(0, 7);
    setSecondaryHexInput(formatted.toUpperCase());
    if (HEX_COLOR_RE.test(formatted)) {
      const upper = formatted.toUpperCase();
      setSettings((s) => ({ ...s, secondary_color: upper }));
    }
  }

  async function handleSaveSettings(nextSettings: KioskSettings = settings) {
    if (!activeStoreId) return;
    setSavingSettings(true);
    try {
      const sanitizedPrimary = normalizeHex(nextSettings.primary_color, DEFAULT_PRIMARY_COLOR);
      const sanitizedSecondary = normalizeHex(
        nextSettings.secondary_color,
        DEFAULT_SECONDARY_COLOR,
      );
      const payload: KioskSettings = {
        ...nextSettings,
        primary_color: sanitizedPrimary,
        accent_color: sanitizedPrimary,
        secondary_color: sanitizedSecondary,
        payment_modes: {
          upi_qr: nextSettings.payment_modes.upi_qr,
          card_tap: nextSettings.payment_modes.card_tap,
          pay_at_counter: false,
        },
      };

      const res = await fetch(`/api/v1/stores/${activeStoreId}/kiosk-settings`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ kiosk_settings: payload }),
      });
      if (res.ok) {
        setSettings(payload);
        setPrimaryHexInput(sanitizedPrimary);
        setSecondaryHexInput(sanitizedSecondary);
        showToast("Kiosk theme, checkout rules, and QR printing settings saved.", "ok");
      } else {
        const errBody = await res.json().catch(() => null);
        showToast(errBody?.error?.message ?? "Could not save kiosk settings.", "error");
      }
    } catch {
      showToast("Network error saving kiosk settings.", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateKiosk(e: FormEvent) {
    e.preventDefault();
    if (!activeStoreId) return;
    if (kioskPin.length > 0 && kioskPin.length !== 4) {
      showToast("Terminal PIN must be exactly 4 digits.", "error");
      return;
    }
    setModalSaving(true);
    try {
      const res = await fetch(`/api/v1/stores/${activeStoreId}/terminals`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          name: kioskName.trim(),
          code: kioskCode ? kioskCode.toUpperCase().trim() : undefined,
          kind: "kiosk",
          pin: kioskPin.length === 4 ? kioskPin : undefined,
          receipt_printer_id: kioskReceiptPrinterId || null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Could not create kiosk terminal.", "error");
        return;
      }
      setOpenAddModal(false);
      setKioskName("");
      setKioskCode("");
      setKioskPin("");
      setKioskReceiptPrinterId("");
      showToast("Kiosk station added.", "ok");
      await loadKiosks();
    } catch {
      showToast("Failed to create kiosk terminal.", "error");
    } finally {
      setModalSaving(false);
    }
  }

  async function handleUpdateKiosk(e: FormEvent) {
    e.preventDefault();
    if (!activeStoreId || !selectedKiosk) return;
    if (kioskPin.length > 0 && kioskPin.length !== 4) {
      showToast("Terminal PIN must be exactly 4 digits.", "error");
      return;
    }
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedKiosk.id}`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({
            name: kioskName.trim(),
            code: kioskCode ? kioskCode.toUpperCase().trim() : undefined,
            status: kioskStatus,
            kind: "kiosk",
            pin: kioskPin.length === 4 ? kioskPin : undefined,
            receipt_printer_id: kioskReceiptPrinterId || null,
          }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Could not update kiosk terminal.", "error");
        return;
      }
      setOpenEditModal(false);
      setKioskPin("");
      showToast("Kiosk station updated.", "ok");
      await loadKiosks();
    } catch {
      showToast("Failed to update kiosk terminal.", "error");
    } finally {
      setModalSaving(false);
    }
  }

  async function handleSetTerminalPin(e: FormEvent) {
    e.preventDefault();
    if (!activeStoreId || !selectedKiosk) return;
    if (kioskPin.length !== 4) {
      showToast("Enter an exact 4-digit PIN.", "error");
      return;
    }
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedKiosk.id}/pin`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({ pin: kioskPin }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Enter a valid 4-digit PIN.", "error");
        return;
      }
      setOpenPinModal(false);
      setKioskPin("");
      showToast(`4-digit PIN saved for ${selectedKiosk.name}.`, "ok");
      await loadKiosks();
    } catch {
      showToast("Failed to save PIN.", "error");
    } finally {
      setModalSaving(false);
    }
  }

  async function handleClearTerminalPin() {
    if (!activeStoreId || !selectedKiosk) return;
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedKiosk.id}/pin`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({ clear: true }),
        },
      );
      if (res.ok) {
        showToast(`4-digit PIN removed from ${selectedKiosk.name}.`, "ok");
      } else {
        showToast("Could not remove terminal PIN.", "error");
      }
      setOpenPinModal(false);
      setKioskPin("");
      await loadKiosks();
    } finally {
      setModalSaving(false);
    }
  }

  async function handlePairSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeStoreId || !selectedKiosk) return;
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${selectedKiosk.id}/pair`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({
            code: pairMode === "enter_code" ? pairingInputCode : undefined,
            device_name: deviceName,
          }),
        },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Pairing failed.", "error");
        return;
      }
      if (pairMode === "generate_code" && body?.data?.pairing_code) {
        setGeneratedPin(body.data.pairing_code);
        showToast("6-digit pairing code generated.", "ok");
      } else {
        setOpenPairModal(false);
        showToast(`${selectedKiosk.name} paired with kiosk display.`, "ok");
        await loadKiosks();
      }
    } catch {
      showToast("Failed to pair kiosk.", "error");
    } finally {
      setModalSaving(false);
    }
  }

  async function handleConfirmUnpair() {
    if (!activeStoreId || !unpairTarget) return;
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${unpairTarget.id}/unpair`,
        {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
        },
      );
      if (res.ok) {
        showToast(`${unpairTarget.name} unpaired.`, "ok");
        setUnpairTarget(null);
        await loadKiosks();
      } else {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not unpair kiosk.", "error");
      }
    } finally {
      setModalSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!activeStoreId || !deleteTarget) return;
    setModalSaving(true);
    try {
      const res = await fetch(
        `/api/v1/stores/${activeStoreId}/terminals/${deleteTarget.id}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
        },
      );
      if (res.ok) {
        showToast(`${deleteTarget.name} removed.`, "ok");
        setDeleteTarget(null);
        await loadKiosks();
      } else {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not delete kiosk.", "error");
      }
    } finally {
      setModalSaving(false);
    }
  }

  function copyText(id: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    showToast("Pairing code copied.", "ok");
    setTimeout(() => setCopiedId(null), 2000);
  }

  function scrollToSection(id: NavSectionId) {
    setActiveNav(id);
    const el = document.getElementById(`kiosk-section-${id}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const onlineCount = kiosks.filter((k) => resolveHealthStatus(k) === "online").length;
  const pairedCount = kiosks.filter((k) => k.is_paired).length;
  const unpairedCount = kiosks.length - pairedCount;

  const activePrimary = normalizeHex(settings.primary_color, DEFAULT_PRIMARY_COLOR);
  const activeSecondary = normalizeHex(settings.secondary_color, DEFAULT_SECONDARY_COLOR);

  const experienceToggles: ReadonlyArray<
    readonly [
      keyof Pick<
        KioskSettings,
        | "require_customer_phone"
        | "require_customer_name"
        | "allow_guest_checkout"
        | "allow_promo_code"
        | "show_product_images"
        | "show_stock_badges"
        | "show_sku_barcode"
        | "enable_barcode_scanner"
        | "enable_upsell_recommendations"
        | "allow_language_switcher"
        | "sound_effects"
        | "require_pin_for_settings"
      >,
      string,
      string,
    ]
  > = [
    [
      "require_customer_phone",
      "Ask for Customer Mobile Number at Checkout",
      "Collect a 10-digit mobile number to link loyalty rewards and send digital bill updates.",
    ],
    [
      "require_customer_name",
      "Ask for Customer Name at Checkout",
      "Print the shopper's name alongside the queue token number on the prepaid kiosk slip.",
    ],
    [
      "allow_guest_checkout",
      "Allow Fast Guest / Anonymous Checkout",
      "Let walk-in shoppers skip customer details and pay immediately via UPI QR or Card.",
    ],
    [
      "allow_promo_code",
      "Show Promo / Coupon Code Input in Cart",
      "Display an optional promo or discount code entry box inside the kiosk cart summary.",
    ],
    [
      "show_product_images",
      "Show High-Resolution Product Photos",
      "Display product photos across category grids, product sheets, and cart drawers.",
    ],
    [
      "show_stock_badges",
      "Show Live Stock Badges on Product Cards",
      "Surface live branch stock indicators and automatically block out-of-stock SKUs.",
    ],
    [
      "show_sku_barcode",
      "Show Product SKU on Product Cards",
      "Display SKU and barcode references beneath product titles for easy shelf verification.",
    ],
    [
      "enable_barcode_scanner",
      "Enable Physical USB Barcode Scanner on Kiosk",
      "Allow shoppers to scan retail product barcodes directly at the kiosk to add items to their bag.",
    ],
    [
      "enable_upsell_recommendations",
      "Show Smart Cart Upsell & Add-On Suggestions",
      "Recommend complementary retail items from the store catalog before checkout.",
    ],
    [
      "allow_language_switcher",
      "Show Language Switcher in Kiosk Header",
      "Allow walk-in shoppers to switch touchscreen interface languages directly from the top bar.",
    ],
    [
      "sound_effects",
      "Touch & Scan Audio Beep Feedback",
      "Play confirmation audio tones when items are tapped, scanned, or paid.",
    ],
    [
      "require_pin_for_settings",
      "Lock Kiosk Admin Mode Behind 4-Digit Terminal PIN",
      "Require the exact 4-digit terminal PIN before staff can open Kiosk Admin settings or exit fullscreen mode.",
    ],
  ];

  return (
    <div className="space-y-6 pb-20">
      {/* Canonical PageHeader */}
      <PageHeader
        icon={<Tablet className="h-5 w-5" />}
        title="In-Store Self-Ordering Kiosks"
        description={`Manage kiosk stations, live terminal health, 4-digit admin PINs, theme colors, prepaid QR slips, and checkout settings for ${stats.branch_name}.`}
        chips={[
          { label: `${kiosks.length} kiosk${kiosks.length === 1 ? "" : "s"}` },
          {
            label: `${onlineCount} online`,
            tone: onlineCount > 0 ? "success" : "neutral",
          },
          {
            label: `${pairedCount} paired`,
            tone: pairedCount > 0 ? "info" : "neutral",
          },
          {
            label: `${unpairedCount} unpaired`,
            tone: unpairedCount > 0 ? "warn" : "neutral",
          },
          { label: `${stats.branch_name} · ${stats.branch_code}`, tone: "accent" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadKiosks()}
              disabled={loading}
              title="Refresh kiosks"
              aria-label="Refresh kiosks"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Link
              href="/printer-setup"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <Printer className="h-3.5 w-3.5 text-muted" />
              <span>Slip &amp; Printer Setup</span>
            </Link>
            <Link
              href="/apps"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft px-3.5 text-xs font-semibold text-accent-strong shadow-2xs transition hover:opacity-90"
            >
              <Tablet className="h-3.5 w-3.5" />
              <span>Download Kiosk App</span>
            </Link>
            <Button
              variant="primary"
              disabled={savingSettings}
              onClick={() => void handleSaveSettings()}
            >
              <Save className="h-4 w-4" />
              <span>{savingSettings ? "Saving..." : "Save All Settings"}</span>
            </Button>
          </div>
        }
      />

      {/* Main Layout: Left Sticky Sub-Nav + Right Scrollable Sections */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left Sticky Sub-Navigation */}
        <div className="space-y-3 lg:sticky lg:top-6 lg:col-span-3">
          <div className="space-y-1 rounded-2xl border border-line bg-surface p-2.5 shadow-2xs">
            {(
              [
                { id: "terminals", label: "Kiosk Terminals", icon: Tablet, count: kiosks.length },
                { id: "settings", label: "Checkout & Catalog", icon: Settings2 },
                { id: "theme", label: "Theme & Branding", icon: Palette },
                { id: "printing", label: "QR & Counter Print", icon: QrCode },
                { id: "media", label: "Media & Screensaver", icon: ImageIcon },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${
                    active
                      ? "bg-accent text-accent-ink shadow-2xs"
                      : "text-muted hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? "text-accent-ink" : "text-faint"}`} />
                    <span>{item.label}</span>
                  </span>
                  {"count" in item ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        active
                          ? "bg-white/20 text-white"
                          : "bg-surface-muted text-muted"
                      }`}
                    >
                      {item.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Quick Branch Info Card */}
          <div className="rounded-2xl border border-accent/20 bg-accent-soft/50 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-ink">
              <span className="size-2 rounded-full bg-accent" />
              <span>{stats.branch_name}</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Branch Code:{" "}
              <span className="font-mono font-bold text-ink">{stats.branch_code}</span>. All kiosks
              in this branch share live catalog stock, MRP discounts, theme branding, and counter
              printer queues.
            </p>
          </div>
        </div>

        {/* Right Content Column */}
        <div className="space-y-8 lg:col-span-9">
          {/* =================================================================
           * SECTION 1: KIOSK TERMINALS
           * ================================================================= */}
          <section id="kiosk-section-terminals" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs">
                  <Tablet className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink">Kiosk Terminals</h2>
                  <p className="text-xs text-muted">
                    Each kiosk touchscreen has its own terminal code, live heartbeat status, exact
                    4-digit PIN, and invoice series.
                  </p>
                </div>
              </div>

              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setKioskName("");
                  setKioskCode("");
                  setKioskPin("");
                  setKioskReceiptPrinterId("");
                  setOpenAddModal(true);
                }}
              >
                <Plus className="h-4 w-4" />
                <span>Add Kiosk Terminal</span>
              </Button>
            </div>

            {/* 3-Step Setup Guide Banner */}
            <div className="rounded-2xl border border-accent/20 bg-accent-soft/35 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <ShieldCheck className="h-4 w-4 text-accent" />
                <span>How Kiosk Sign-In, Hardware Pairing &amp; Counter Validation Works</span>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-2xs">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                      1
                    </span>
                    Add Terminal &amp; 4-Digit PIN
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                    Create a kiosk station (e.g. K1, K2) and set a 4-digit security PIN to protect
                    the Kiosk Admin settings panel.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-2xs">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                      2
                    </span>
                    Pair via 6-Digit Code
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                    On the Kiosk App touchscreen, pair instantly via a 6-digit sync code and
                    monitor live heartbeats from the Info inspector.
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface p-3.5 shadow-2xs">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] font-bold text-accent-ink">
                      3
                    </span>
                    Prepay &rarr; QR Slip &rarr; Counter
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                    Shopper pays online at the kiosk and receives a prepaid QR slip. Scanning the QR
                    at POS validates &amp; prints the handover receipt.
                  </p>
                </div>
              </div>
            </div>

            {/* Kiosk Cards Grid */}
            {loading ? (
              <div className="rounded-2xl border border-line bg-surface p-12 text-center text-xs font-medium text-muted shadow-2xs">
                <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin text-accent" />
                Loading kiosk stations and live health status...
              </div>
            ) : kiosks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center shadow-2xs">
                <Tablet className="mx-auto h-10 w-10 text-faint" />
                <h3 className="mt-3 text-sm font-semibold text-ink">
                  No Kiosk Terminals Added Yet
                </h3>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted">
                  Add your first self-ordering kiosk station for {stats.branch_name} to enable
                  walk-in shopper self-checkout.
                </p>
                <div className="mt-4">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setKioskName("Front Entrance Kiosk #1");
                      setKioskCode("K1");
                      setKioskPin("");
                      setKioskReceiptPrinterId("");
                      setOpenAddModal(true);
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    <span>Add First Kiosk (K1)</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                {kiosks.map((k) => {
                  const healthStatus = resolveHealthStatus(k);
                  const connectionSubtext = formatCardConnectionSubtext(k);
                  return (
                    <div
                      key={k.id}
                      className="flex flex-col justify-between space-y-4 rounded-2xl border border-line bg-surface p-4 shadow-2xs transition hover:border-accent/35"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
                              <Tablet className="h-5 w-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h3 className="truncate text-sm font-bold text-ink">{k.name}</h3>
                                <span className="shrink-0 rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 font-mono text-[10px] font-bold text-accent-strong">
                                  {k.code}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-[11px] text-muted">
                                {k.device_name ||
                                  (k.is_paired
                                    ? "Paired Kiosk Touchscreen"
                                    : "Unpaired Kiosk Station")}
                              </p>
                              <p className="mt-0.5 truncate text-[10.5px] text-faint">
                                {connectionSubtext}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <TerminalHealthBadge status={healthStatus} compact />
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                k.has_pin
                                  ? "border-accent/25 bg-accent-soft text-accent-strong"
                                  : "border-line bg-surface-muted text-muted"
                              }`}
                            >
                              {k.has_pin ? (
                                <Lock className="h-2.5 w-2.5" />
                              ) : (
                                <Unlock className="h-2.5 w-2.5" />
                              )}
                              {k.has_pin ? "PIN" : "No PIN"}
                            </span>
                            <TerminalHealthInspectorButton onClick={() => setHealthTarget(k)} />
                          </div>
                        </div>

                        {/* Receipt Printer Assignment Row */}
                        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-1.5 text-[11px]">
                          <div className="flex min-w-0 items-center gap-2">
                            <Printer className="h-3.5 w-3.5 shrink-0 text-accent" />
                            <span className="truncate font-medium text-ink">
                              {k.receipt_printer?.name || "Default Store Printer"}
                            </span>
                          </div>
                          <Link
                            href="/printers"
                            className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-semibold text-accent hover:underline"
                          >
                            Printers
                            <ExternalLink className="h-2.5 w-2.5" />
                          </Link>
                        </div>

                        {/* App Device Pairing Status Bar */}
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-1.5">
                          <span className="truncate font-mono text-[11px] text-muted">
                            {k.is_paired
                              ? `App paired · ${k.device_name || k.code}`
                              : k.pairing_code
                                ? `Pairing code: ${k.pairing_code}`
                                : `Terminal ${k.code} · Pair in Kiosk App`}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {k.pairing_code && !k.is_paired ? (
                              <button
                                type="button"
                                onClick={() => copyText(k.id, k.pairing_code || "")}
                                className="cursor-pointer rounded-lg border border-accent/25 bg-surface px-2 py-1 text-[11px] font-semibold text-accent-strong shadow-2xs transition hover:bg-accent-soft"
                              >
                                {copiedId === k.id ? (
                                  <Check className="mr-1 inline h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="mr-1 inline h-3 w-3" />
                                )}
                                {copiedId === k.id ? "Copied" : "Copy Code"}
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-[10.5px] font-semibold text-muted">
                                <QrCode className="h-3 w-3 text-accent" />
                                Native App
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Card Actions Footer */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {k.is_paired ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setUnpairTarget(k)}
                            >
                              <Unlink className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                              <span>Unpair</span>
                            </Button>
                          ) : (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => {
                                setSelectedKiosk(k);
                                setPairingInputCode("");
                                setDeviceName(k.device_name || `Kiosk ${k.code} Display`);
                                setGeneratedPin(null);
                                setPairMode("enter_code");
                                setOpenPairModal(true);
                              }}
                            >
                              <QrCode className="h-3.5 w-3.5" />
                              <span>Pair Station</span>
                            </Button>
                          )}

                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setSelectedKiosk(k);
                              setKioskPin("");
                              setOpenPinModal(true);
                            }}
                          >
                            <KeyRound className="h-3.5 w-3.5 text-muted" />
                            <span>{k.has_pin ? "Change PIN" : "Set PIN"}</span>
                          </Button>

                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setSelectedKiosk(k);
                              setKioskName(k.name);
                              setKioskCode(k.code);
                              setKioskStatus(k.status === "inactive" ? "inactive" : "active");
                              setKioskPin("");
                              setKioskReceiptPrinterId(k.receipt_printer_id ?? "");
                              setOpenEditModal(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5 text-muted" />
                            <span>Edit</span>
                          </Button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(k)}
                          title={`Delete ${k.name}`}
                          aria-label={`Delete ${k.name}`}
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border border-rose-200 bg-rose-50/70 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* =================================================================
           * SECTION 2: KIOSK SETTINGS & CHECKOUT FLOW
           * ================================================================= */}
          <section id="kiosk-section-settings" className="space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs">
                <Settings2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-ink">
                  Kiosk Settings &amp; Checkout Flow
                </h2>
                <p className="text-xs text-muted">
                  Every setting below maps 1-to-1 to the live Kiosk App experience.
                </p>
              </div>
            </div>

            {/* Master Toggle Card */}
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-accent/25 bg-accent-soft/45 p-4 shadow-2xs">
              <div>
                <h3 className="text-xs font-bold text-ink">
                  Enable Self-Service Kiosk Ordering
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Allow walk-in shoppers in {stats.branch_name} to browse the live store catalog,
                  pay online, and print prepaid QR handover slips.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                aria-label="Enable Self-Service Kiosk Ordering"
                onClick={() => setSettings((s) => ({ ...s, enabled: !s.enabled }))}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  settings.enabled ? "bg-accent" : "bg-line"
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                    settings.enabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {/* Customer Experience & Checkout Flow — All 12 Real Retail Toggles */}
            <div className="divide-y divide-line/80 overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <div className="bg-accent-soft/30 p-4">
                <h3 className="text-xs font-bold text-ink">
                  Customer Experience &amp; Checkout Flow
                </h3>
                <p className="text-xs text-muted">
                  Control checkout fields, promo codes, product cards, USB barcode scanning,
                  languages, sound feedback, and 4-digit admin PIN lock.
                </p>
              </div>

              {experienceToggles.map(([key, title, desc]) => {
                const enabled = Boolean(settings[key]);
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-4 p-4 transition hover:bg-bg/50"
                  >
                    <div>
                      <div className="text-xs font-semibold text-ink">{title}</div>
                      <div className="mt-0.5 text-[11px] text-muted">{desc}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={title}
                      onClick={() => setSettings((s) => ({ ...s, [key]: !s[key] }))}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                        enabled ? "bg-accent" : "bg-line"
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                          enabled ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Catalog Layout, Tax Display & Strictly Prepaid Payment Modes Grid */}
            <div className="grid gap-4 sm:grid-cols-2">
              {/* Catalog Layout & Tax Display Card */}
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex items-center gap-2">
                  <LayoutGrid className="h-4 w-4 text-accent" />
                  <div>
                    <h3 className="text-xs font-bold text-ink">
                      Catalog Grid, Tax Display &amp; Session
                    </h3>
                    <p className="text-[11px] text-muted">
                      Controls touchscreen density, GST/tax display, idle reset, and carry bag fee.
                    </p>
                  </div>
                </div>

                {/* Layout Columns Selector (2 / 3 / 4) */}
                <div>
                  <label className="block text-[11px] font-semibold text-ink">
                    Product Grid Density (Columns)
                  </label>
                  <div className="mt-1.5 grid grid-cols-3 gap-2">
                    {(["2", "3", "4"] as const).map((cols) => {
                      const active = settings.layout_columns === cols;
                      return (
                        <button
                          key={cols}
                          type="button"
                          onClick={() => setSettings((s) => ({ ...s, layout_columns: cols }))}
                          className={`h-9 cursor-pointer rounded-xl border text-xs font-semibold transition ${
                            active
                              ? "border-accent bg-accent-soft text-accent-strong"
                              : "border-line bg-bg/60 text-muted hover:text-ink"
                          }`}
                        >
                          {cols} Columns
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tax Display Mode Selector (inclusive / exclusive / breakdown) */}
                <div>
                  <label className="block text-[11px] font-semibold text-ink">
                    Tax Display Mode
                  </label>
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ["inclusive", "Inclusive"],
                        ["exclusive", "Exclusive"],
                        ["breakdown", "Breakdown"],
                      ] as const
                    ).map(([mode, label]) => {
                      const active = settings.tax_display_mode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSettings((s) => ({ ...s, tax_display_mode: mode }))}
                          className={`h-9 cursor-pointer rounded-xl border text-xs font-semibold transition ${
                            active
                              ? "border-accent bg-accent-soft text-accent-strong"
                              : "border-line bg-bg/60 text-muted hover:text-ink"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[10.5px] text-muted">
                    {settings.tax_display_mode === "inclusive"
                      ? "Prices include GST; shoppers see final payable prices on every product card."
                      : settings.tax_display_mode === "exclusive"
                        ? "Base prices shown on catalog; tax is added in the cart summary."
                        : "Shows full CGST / SGST line-by-line tax breakdown inside the cart summary."}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="block text-[11px] font-semibold text-ink">
                    Idle Reset Timeout (Sec)
                    <input
                      type="number"
                      min={30}
                      max={600}
                      value={settings.idle_timeout_seconds}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          idle_timeout_seconds: Math.max(
                            30,
                            Math.min(600, Number(e.target.value) || 90),
                          ),
                        }))
                      }
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-[11px] font-semibold text-ink">
                    Carry Bag Fee (₹)
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={Math.round((settings.carry_bag_fee_paise || 0) / 100)}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          carry_bag_fee_paise: Math.max(
                            0,
                            Math.round(Number(e.target.value) * 100),
                          ),
                        }))
                      }
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              </div>

              {/* Strictly Prepaid Payment Modes Card */}
              <div className="flex flex-col justify-between space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-ink">Prepaid Kiosk Payment Modes</h3>
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                        Strictly Prepaid
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Every kiosk order is paid upfront before a verified handover QR slip prints.
                    </p>
                  </div>

                  {(
                    [
                      [
                        "upi_qr",
                        "UPI Dynamic QR (Instant Prepaid)",
                        "Displays dynamic UPI QR on kiosk screen; issues verified paid QR slip immediately on capture.",
                      ],
                      [
                        "card_tap",
                        "Card / NFC Tap & Pay Reader",
                        "Integrated Pine Labs / Razorpay POS card terminal connected to the kiosk station.",
                      ],
                    ] as const
                  ).map(([k, label, sub]) => (
                    <label
                      key={k}
                      className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-bg/40 p-3 text-xs transition hover:border-accent/30 hover:bg-bg/80"
                    >
                      <input
                        type="checkbox"
                        checked={settings.payment_modes[k]}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            payment_modes: {
                              ...s.payment_modes,
                              [k]: e.target.checked,
                              pay_at_counter: false,
                            },
                          }))
                        }
                        className="mt-0.5 h-4 w-4 cursor-pointer rounded accent-accent"
                      />
                      <div>
                        <div className="font-semibold text-ink">{label}</div>
                        <div className="mt-0.5 text-[11px] text-muted">{sub}</div>
                      </div>
                    </label>
                  ))}
                </div>

                <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-200">
                  Self-service kiosks operate on instant prepaid settlement only. Configure live
                  payment gateways under{" "}
                  <Link href="/integrations" className="font-semibold underline">
                    Payment Gateways
                  </Link>
                  .
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
           * SECTION 3: KIOSK THEME & BRANDING COLORS
           * ================================================================= */}
          <section id="kiosk-section-theme" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs">
                  <Palette className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink">
                    Kiosk Theme &amp; Branding Colors
                  </h2>
                  <p className="text-xs text-muted">
                    Customize Primary buttons and Secondary price/badge accents rendered in the
                    Kiosk App.
                  </p>
                </div>
              </div>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  applyThemeColors(DEFAULT_PRIMARY_COLOR, DEFAULT_SECONDARY_COLOR);
                  showToast("Theme colors reset to default Burnt Orange + Emerald.", "info");
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset to Default Colors
              </Button>
            </div>

            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="grid gap-6 lg:grid-cols-12">
                {/* Left: Color Pickers + 5 Curated Presets */}
                <div className="space-y-5 lg:col-span-7">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {/* Primary Color Picker */}
                    <div className="rounded-xl border border-line bg-bg/50 p-3.5">
                      <label className="block text-xs font-bold text-ink">
                        Primary Color
                      </label>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Action buttons, active category pills, and checkout CTA.
                      </p>
                      <div className="mt-2.5 flex items-center gap-2.5">
                        <input
                          type="color"
                          aria-label="Primary Kiosk Color Picker"
                          value={activePrimary}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            setPrimaryHexInput(val);
                            setSettings((s) => ({
                              ...s,
                              primary_color: val,
                              accent_color: val,
                            }));
                          }}
                          className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-surface p-1"
                        />
                        <input
                          type="text"
                          value={primaryHexInput}
                          onChange={(e) => handlePrimaryHexChange(e.target.value)}
                          onBlur={() => setPrimaryHexInput(activePrimary)}
                          maxLength={7}
                          placeholder="#EA580C"
                          aria-label="Primary Kiosk Color Hex"
                          className="h-10 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold uppercase text-ink outline-none focus:border-accent"
                        />
                      </div>
                    </div>

                    {/* Secondary Color Picker */}
                    <div className="rounded-xl border border-line bg-bg/50 p-3.5">
                      <label className="block text-xs font-bold text-ink">
                        Secondary Color
                      </label>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Product prices, live stock badges, and savings highlights.
                      </p>
                      <div className="mt-2.5 flex items-center gap-2.5">
                        <input
                          type="color"
                          aria-label="Secondary Kiosk Color Picker"
                          value={activeSecondary}
                          onChange={(e) => {
                            const val = e.target.value.toUpperCase();
                            setSecondaryHexInput(val);
                            setSettings((s) => ({ ...s, secondary_color: val }));
                          }}
                          className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-surface p-1"
                        />
                        <input
                          type="text"
                          value={secondaryHexInput}
                          onChange={(e) => handleSecondaryHexChange(e.target.value)}
                          onBlur={() => setSecondaryHexInput(activeSecondary)}
                          maxLength={7}
                          placeholder="#16A34A"
                          aria-label="Secondary Kiosk Color Hex"
                          className="h-10 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-xs font-semibold uppercase text-ink outline-none focus:border-accent"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 5 Curated One-Click Retail Theme Presets */}
                  <div>
                    <div className="text-xs font-bold text-ink">
                      Curated Retail Theme Presets
                    </div>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      {KIOSK_THEME_PRESETS.map((preset) => {
                        const isSelected =
                          activePrimary.toUpperCase() === preset.primary.toUpperCase() &&
                          activeSecondary.toUpperCase() === preset.secondary.toUpperCase();
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyThemeColors(preset.primary, preset.secondary)}
                            className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                              isSelected
                                ? "border-accent bg-accent-soft/50 ring-1 ring-accent/30"
                                : "border-line bg-bg/40 hover:border-accent/40 hover:bg-surface-muted/60"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="flex shrink-0 items-center -space-x-1.5">
                                <span
                                  className="size-5 rounded-full border-2 border-surface shadow-2xs"
                                  style={{ backgroundColor: preset.primary }}
                                />
                                <span
                                  className="size-5 rounded-full border-2 border-surface shadow-2xs"
                                  style={{ backgroundColor: preset.secondary }}
                                />
                              </span>
                              <span className="truncate text-[11.5px] font-semibold text-ink">
                                {preset.name}
                              </span>
                            </div>
                            {isSelected ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right: Live Mini Kiosk Product Card Preview */}
                <div className="lg:col-span-5">
                  <div className="rounded-2xl border border-line bg-bg/70 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted">
                        Live Kiosk App Preview
                      </span>
                      <span className="font-mono text-[10px] text-muted">
                        {activePrimary} · {activeSecondary}
                      </span>
                    </div>

                    {/* Mini Kiosk Product Card */}
                    <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
                      {settings.show_product_images ? (
                        <div className="relative h-28 w-full bg-surface-muted">
                          <img
                            src="https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=600&q=80"
                            alt="Sample retail product preview"
                            className="h-full w-full object-cover"
                          />
                          {settings.show_stock_badges ? (
                            <span
                              className="absolute top-2.5 left-2.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs"
                              style={{ backgroundColor: activeSecondary }}
                            >
                              In Stock · 24 left
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between border-b border-line/70 px-3.5 py-2.5">
                          <span className="text-[10.5px] font-semibold text-muted">
                            Image Hidden Mode
                          </span>
                          {settings.show_stock_badges ? (
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
                              style={{ backgroundColor: activeSecondary }}
                            >
                              In Stock
                            </span>
                          ) : null}
                        </div>
                      )}

                      <div className="space-y-2.5 p-3.5">
                        <div>
                          <p className="text-xs font-bold text-ink">
                            Organic Farm Fresh Milk 1L
                          </p>
                          {settings.show_sku_barcode ? (
                            <p className="mt-0.5 font-mono text-[10px] text-muted">
                              SKU: DRY-MLK-1000
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div>
                            <div
                              className="text-base font-extrabold tabular-nums"
                              style={{ color: activeSecondary }}
                            >
                              ₹72.00
                            </div>
                            <div className="text-[10px] text-muted">
                              {settings.tax_display_mode === "exclusive"
                                ? "+ GST at checkout"
                                : settings.tax_display_mode === "breakdown"
                                  ? "Incl. 5% GST split"
                                  : "Incl. all taxes"}
                            </div>
                          </div>

                          <div
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[11px] font-bold text-white shadow-2xs"
                            style={{ backgroundColor: activePrimary }}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Mini Kiosk Checkout CTA Bar */}
                    <div
                      className="mt-3 flex items-center justify-between rounded-xl px-3.5 py-2.5 text-white shadow-xs"
                      style={{ backgroundColor: activePrimary }}
                    >
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold">
                        <ShoppingBag className="h-3.5 w-3.5" />
                        2 Items in Bag
                      </span>
                      <span className="text-[11px] font-extrabold tabular-nums">
                        Pay ₹144.00 &rarr;
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
           * SECTION 4: KIOSK QR RECEIPT & COUNTER VALIDATION PRINTING
           * ================================================================= */}
          <section id="kiosk-section-printing" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs">
                  <QrCode className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink">
                    Kiosk QR Slip &rarr; Counter Scan Dual-Receipt Rules
                  </h2>
                  <p className="text-xs text-muted">
                    Receipt #1 prints at the Kiosk with a validation QR code. Receipt #2 prints at
                    the Counter when staff scan that QR.{" "}
                    <span className="font-medium text-accent">
                      Synced live with Printer Setup &rarr; Kiosk Channel.
                    </span>
                  </p>
                </div>
              </div>
              <Link
                href="/printer-setup"
                className="flex items-center gap-1 text-xs font-semibold text-accent transition hover:underline"
              >
                <span>Full Printer Setup</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* Receipt #1: Kiosk Slip */}
              <div className="space-y-3.5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex items-center justify-between border-b border-line/70 pb-3">
                  <span className="text-xs font-bold text-ink">1. Kiosk Prepaid Order Slip</span>
                  <span className="rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[10px] font-bold text-accent-strong">
                    Prints at Kiosk
                  </span>
                </div>

                {(
                  [
                    [
                      "auto_print_kiosk_slip",
                      "Auto-print slip immediately when payment is captured",
                    ],
                    [
                      "print_validation_qr",
                      "Print scannable validation QR code on kiosk receipt",
                    ],
                    [
                      "print_queue_token_banner",
                      "Print large queue token banner (e.g. TOKEN #K-001)",
                    ],
                    ["print_itemized_lines", "Include itemized product list on kiosk slip"],
                  ] as const
                ).map(([k, label]) => (
                  <label
                    key={k}
                    className="flex cursor-pointer items-center justify-between gap-2 text-xs text-ink"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={settings.printing[k]}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          printing: { ...s.printing, [k]: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 cursor-pointer rounded accent-accent"
                    />
                  </label>
                ))}

                <div className="pt-2">
                  <label className="block text-[11px] font-semibold text-ink">
                    Kiosk Slip Instruction Line
                    <input
                      value={settings.printing.kiosk_slip_instruction}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          printing: { ...s.printing, kiosk_slip_instruction: e.target.value },
                        }))
                      }
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              </div>

              {/* Receipt #2: Counter Handover Receipt */}
              <div className="space-y-3.5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex items-center justify-between border-b border-line/70 pb-3">
                  <span className="text-xs font-bold text-ink">
                    2. Counter QR Validation Receipt
                  </span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                    Prints at Counter on Scan
                  </span>
                </div>

                {(
                  [
                    [
                      "auto_print_counter_handover_receipt",
                      "Auto-print 2nd handover receipt when QR is scanned",
                    ],
                    [
                      "single_use_qr_redemption",
                      "Block duplicate QR scans (Single-use redemption lock)",
                    ],
                    [
                      "require_paid_status_on_scan",
                      "Verify PAID status before releasing handover receipt",
                    ],
                    [
                      "print_serving_checklist",
                      "Print item handover checkboxes for counter staff",
                    ],
                  ] as const
                ).map(([k, label]) => (
                  <label
                    key={k}
                    className="flex cursor-pointer items-center justify-between gap-2 text-xs text-ink"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={settings.printing[k]}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          printing: { ...s.printing, [k]: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 cursor-pointer rounded accent-accent"
                    />
                  </label>
                ))}

                <div className="pt-2">
                  <label className="block text-[11px] font-semibold text-ink">
                    Counter Verification Stamp Header
                    <input
                      value={settings.printing.counter_stamp_text}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          printing: { ...s.printing, counter_stamp_text: e.target.value },
                        }))
                      }
                      className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
           * SECTION 5: MEDIA, BANNERS & IDLE SCREENSAVER
           * ================================================================= */}
          <section id="kiosk-section-media" className="space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/25 bg-accent-soft text-accent shadow-2xs">
                <ImageIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-ink">
                  Kiosk Media, Banner &amp; Idle Screensaver
                </h2>
                <p className="text-xs text-muted">
                  Customize the promotional hero banner, welcome text, and attract-screen loop
                  displayed on kiosks.
                </p>
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-ink">
                  Welcome Headline
                  <input
                    value={settings.welcome_title}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, welcome_title: e.target.value }))
                    }
                    className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Welcome Subtitle
                  <input
                    value={settings.welcome_subtitle}
                    onChange={(e) =>
                      setSettings((s) => ({ ...s, welcome_subtitle: e.target.value }))
                    }
                    className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-xs font-semibold text-ink">
                <span>Show ordering-screen promotional banner</span>
                <input
                  type="checkbox"
                  checked={settings.show_menu_banner === true}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, show_menu_banner: e.target.checked }))
                  }
                  className="h-4 w-4 cursor-pointer rounded accent-accent"
                />
              </label>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Promo Hero Banner URL
                </label>
                <input
                  value={settings.banner_url}
                  onChange={(e) => setSettings((s) => ({ ...s, banner_url: e.target.value }))}
                  placeholder="https://..."
                  className="mt-1.5 h-9 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                />
                {settings.banner_url ? (
                  <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface-muted shadow-2xs">
                    <img
                      src={settings.banner_url}
                      alt="Kiosk Promo Banner"
                      className="h-48 w-full object-cover"
                    />
                  </div>
                ) : null}
              </div>

              <div className="border-t border-line/70 pt-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-ink">
                      Idle Screensaver / Attract Loop Slides
                    </h4>
                    <p className="mt-0.5 text-[11px] text-muted">
                      Rotates automatically when the kiosk has been idle for{" "}
                      {settings.idle_timeout_seconds} seconds.
                    </p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {settings.screensaver_urls.map((url, idx) => {
                    const isVideo =
                      /\.(mp4|webm|mov|m4v|ogg)(\?|$)/i.test(url) ||
                      url.startsWith("data:video/");
                    return (
                      <div
                        key={idx}
                        className="group relative overflow-hidden rounded-xl border border-line bg-slate-950 shadow-2xs"
                      >
                        {isVideo ? (
                          <video
                            src={url}
                            autoPlay
                            muted
                            loop
                            playsInline
                            className="h-28 w-full object-cover"
                          />
                        ) : (
                          <img
                            src={url}
                            alt={`Slide ${idx + 1}`}
                            className="h-28 w-full object-cover"
                          />
                        )}
                        <span className="absolute top-2 left-2 rounded-md bg-slate-900/80 px-2 py-0.5 text-[9px] font-bold uppercase text-white backdrop-blur-xs">
                          {isVideo ? "Video" : "Image"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSettings((s) => ({
                              ...s,
                              screensaver_urls: s.screensaver_urls.filter((_, i) => i !== idx),
                            }))
                          }
                          className="absolute top-2 right-2 cursor-pointer rounded-md bg-surface/95 px-2 py-0.5 text-[10px] font-semibold text-rose-700 shadow-xs transition hover:bg-surface dark:text-rose-400"
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3.5 flex items-center gap-2">
                  <input
                    value={screensaverUrl}
                    onChange={(e) => setNewScreensaverUrl(e.target.value)}
                    placeholder="Add screensaver image or video URL (https://... .jpg, .png, .mp4, .webm)"
                    className="h-10 flex-1 rounded-xl border border-line bg-bg px-3.5 text-xs text-ink outline-none focus:border-accent"
                  />
                  <Button
                    variant="secondary"
                    onClick={() => {
                      if (!screensaverUrl.trim()) return;
                      setSettings((s) => ({
                        ...s,
                        screensaver_urls: [...s.screensaver_urls, screensaverUrl.trim()],
                      }));
                      setNewScreensaverUrl("");
                    }}
                  >
                    + Add Slide
                  </Button>
                </div>
              </div>

              <div className="flex justify-end border-t border-line/70 pt-4">
                <Button
                  variant="primary"
                  disabled={savingSettings}
                  onClick={() => void handleSaveSettings()}
                >
                  <Save className="h-4 w-4" />
                  <span>{savingSettings ? "Saving..." : "Save Kiosk Settings"}</span>
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Shared Terminal Health & Connection History Inspector Modal */}
      <TerminalHealthModal
        open={Boolean(healthTarget)}
        onClose={() => setHealthTarget(null)}
        scope="store"
        storeId={activeStoreId}
        terminalId={healthTarget?.id ?? null}
        fallback={healthTarget}
      />

      {/* =================================================================
       * MODAL 1: ADD KIOSK TERMINAL (Strict 4-Digit PIN)
       * ================================================================= */}
      {openAddModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <h3 className="text-base font-bold text-ink">Add Self-Ordering Kiosk</h3>
              <button
                type="button"
                onClick={() => setOpenAddModal(false)}
                aria-label="Close modal"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateKiosk} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink">
                  Kiosk Station Name *
                </label>
                <input
                  required
                  value={kioskName}
                  onChange={(e) => setKioskName(e.target.value)}
                  placeholder="e.g. Entrance Self-Order Kiosk #1"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink">Kiosk Code</label>
                  <input
                    value={kioskCode}
                    onChange={(e) => setKioskCode(e.target.value.toUpperCase())}
                    placeholder="Auto (e.g. K1)"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    4-Digit Terminal PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    minLength={4}
                    maxLength={4}
                    pattern="[0-9]{4}"
                    value={kioskPin}
                    onChange={(e) => setKioskPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="4 digits (Optional)"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs tracking-widest text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>
              {kioskPin.length > 0 && kioskPin.length !== 4 ? (
                <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                  Enter exactly 4 digits or leave blank.
                </p>
              ) : null}

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Receipt Printer
                </label>
                <select
                  value={kioskReceiptPrinterId}
                  onChange={(e) => setKioskReceiptPrinterId(e.target.value)}
                  className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="">Default Store Printer</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_default ? " · Branch Default" : ""}
                      {p.status ? ` (${p.status})` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-muted">
                  Prepaid kiosk QR slips will print to this printer, or inherit the default store printer.
                </p>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpenAddModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={modalSaving || (kioskPin.length > 0 && kioskPin.length !== 4)}
                >
                  {modalSaving ? "Creating..." : "Create Kiosk"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* =================================================================
       * MODAL 2: EDIT KIOSK TERMINAL (Strict 4-Digit PIN)
       * ================================================================= */}
      {openEditModal && selectedKiosk ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <h3 className="text-base font-bold text-ink">
                Edit Kiosk ({selectedKiosk.code})
              </h3>
              <button
                type="button"
                onClick={() => setOpenEditModal(false)}
                aria-label="Close modal"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateKiosk} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-ink">Kiosk Name *</label>
                <input
                  required
                  value={kioskName}
                  onChange={(e) => setKioskName(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink">Kiosk Code</label>
                  <input
                    value={kioskCode}
                    onChange={(e) => setKioskCode(e.target.value.toUpperCase())}
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs uppercase text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">Status</label>
                  <select
                    value={kioskStatus}
                    onChange={(e) => setKioskStatus(e.target.value as "active" | "inactive")}
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Standby / Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  4-Digit Terminal PIN (Optional)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={kioskPin}
                  onChange={(e) => setKioskPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder={
                    selectedKiosk.has_pin
                      ? "Leave blank to keep existing PIN"
                      : "4 digits (e.g. 2580)"
                  }
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs tracking-widest text-ink outline-none focus:border-accent"
                />
                {kioskPin.length > 0 && kioskPin.length !== 4 ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Enter exactly 4 digits or leave blank.
                  </p>
                ) : null}
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  Receipt Printer
                </label>
                <select
                  value={kioskReceiptPrinterId}
                  onChange={(e) => setKioskReceiptPrinterId(e.target.value)}
                  className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                >
                  <option value="">Default Store Printer</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_default ? " · Branch Default" : ""}
                      {p.status ? ` (${p.status})` : ""}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-muted">
                  Choose a dedicated thermal printer attached to this kiosk station, or use the store default.
                </p>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpenEditModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={modalSaving || (kioskPin.length > 0 && kioskPin.length !== 4)}
                >
                  {modalSaving ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* =================================================================
       * MODAL 3: SET / MANAGE STRICT 4-DIGIT TERMINAL PIN
       * ================================================================= */}
      {openPinModal && selectedKiosk ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-accent" />
                <h3 className="text-base font-bold text-ink">
                  4-Digit Terminal PIN — {selectedKiosk.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpenPinModal(false)}
                aria-label="Close PIN modal"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSetTerminalPin} className="mt-4 space-y-4">
              <p className="text-xs leading-relaxed text-muted">
                This exact 4-digit PIN is required when selecting this terminal or when{" "}
                <strong className="font-semibold text-ink">
                  long-pressing the Store Name on the top-left of the Kiosk screen
                </strong>{" "}
                to open the Kiosk Admin panel (manage items, stock, printers, and terminal
                settings).
              </p>

              <div>
                <label className="block text-xs font-semibold text-ink">
                  4-Digit Terminal PIN *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  minLength={4}
                  maxLength={4}
                  pattern="[0-9]{4}"
                  value={kioskPin}
                  onChange={(e) => setKioskPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-bg px-3 text-center font-mono text-lg tracking-[0.4em] text-ink outline-none focus:border-accent"
                />
                <p className="mt-1 text-[11px] text-muted">{kioskPin.length}/4 digits entered</p>
              </div>

              <div className="flex items-center justify-between border-t border-line pt-3.5">
                {selectedKiosk.has_pin ? (
                  <button
                    type="button"
                    disabled={modalSaving}
                    onClick={() => void handleClearTerminalPin()}
                    className="cursor-pointer text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                  >
                    Remove PIN
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setOpenPinModal(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={modalSaving || kioskPin.length !== 4}
                  >
                    {modalSaving ? "Saving..." : "Save PIN"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* =================================================================
       * MODAL 4: PAIR KIOSK (6-DIGIT CODE)
       * ================================================================= */}
      {openPairModal && selectedKiosk ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <h3 className="text-base font-bold text-ink">
                Pair Hardware Display — {selectedKiosk.name} ({selectedKiosk.code})
              </h3>
              <button
                type="button"
                onClick={() => setOpenPairModal(false)}
                aria-label="Close pair modal"
                title="Close"
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex rounded-xl bg-surface-muted p-1">
              <button
                type="button"
                onClick={() => {
                  setPairMode("enter_code");
                  setGeneratedPin(null);
                }}
                className={`flex-1 cursor-pointer rounded-lg py-2 text-xs font-semibold transition ${
                  pairMode === "enter_code"
                    ? "bg-surface text-accent-strong shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Enter Code from Kiosk
              </button>
              <button
                type="button"
                onClick={() => setPairMode("generate_code")}
                className={`flex-1 cursor-pointer rounded-lg py-2 text-xs font-semibold transition ${
                  pairMode === "generate_code"
                    ? "bg-surface text-accent-strong shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                Generate 6-Digit Code
              </button>
            </div>

            <form onSubmit={handlePairSubmit} className="mt-4 space-y-4">
              {pairMode === "enter_code" ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      6-Digit Code Shown on Kiosk Screen
                    </label>
                    <input
                      required
                      value={pairingInputCode}
                      onChange={(e) => setPairingInputCode(e.target.value)}
                      placeholder="123-456"
                      className="mt-1.5 h-11 w-full rounded-xl border border-line bg-bg px-3 text-center font-mono text-lg tracking-widest text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      Hardware Device Label
                    </label>
                    <input
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      placeholder="e.g. Entrance 24-inch Touch Kiosk"
                      className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </>
              ) : generatedPin ? (
                <div className="rounded-2xl border border-accent/25 bg-accent-soft/50 p-5 text-center">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-accent-strong">
                    Enter this code on the Kiosk App
                  </div>
                  <div className="mt-2 font-mono text-4xl font-bold tracking-widest text-accent">
                    {generatedPin}
                  </div>
                  <p className="mt-1.5 text-xs text-muted">Valid for 10 minutes.</p>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted">
                  Generate a 6-digit pairing code to enter on the Kiosk App screen for branch{" "}
                  <span className="font-semibold text-ink">{stats.branch_name}</span> &rarr;{" "}
                  <span className="font-semibold text-ink">{selectedKiosk.code}</span>.
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-line pt-3.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setOpenPairModal(false)}
                >
                  Close
                </Button>
                {!generatedPin ? (
                  <Button type="submit" variant="primary" size="sm" disabled={modalSaving}>
                    {modalSaving
                      ? "Working..."
                      : pairMode === "enter_code"
                        ? "Pair Kiosk Now"
                        : "Generate Code"}
                  </Button>
                ) : null}
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* =================================================================
       * MODAL 5: CONFIRM UNPAIR LIVE KIOSK
       * ================================================================= */}
      {unpairTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                <Unlink className="h-4.5 w-4.5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Unpair {unpairTarget.name} ({unpairTarget.code})?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  This immediately disconnects{" "}
                  <span className="font-semibold text-ink">
                    {unpairTarget.device_name || "the active kiosk screen"}
                  </span>{" "}
                  and revokes its device token. Shoppers at this station will not be able to place
                  orders until it is re-paired.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setUnpairTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={modalSaving}
                onClick={() => void handleConfirmUnpair()}
              >
                {modalSaving ? "Unpairing..." : "Unpair Station"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* =================================================================
       * MODAL 6: CONFIRM DELETE KIOSK
       * ================================================================= */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 className="h-4.5 w-4.5" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">
                  Delete {deleteTarget.name} ({deleteTarget.code})?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Removing this kiosk station disconnects any paired touchscreen permanently.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={modalSaving}
                onClick={() => void handleConfirmDelete()}
              >
                {modalSaving ? "Deleting..." : "Delete Kiosk"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

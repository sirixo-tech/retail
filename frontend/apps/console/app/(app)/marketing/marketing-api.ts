export type MarketingChannel = "whatsapp" | "sms" | "email";

export interface ChannelReadiness {
  configured: boolean;
  connected: boolean;
  status: string;
  missing_reason: string | null;
  sender: string | null;
}

export interface ChannelStatusMap {
  whatsapp: ChannelReadiness;
  email: ChannelReadiness;
  sms: ChannelReadiness;
}

export interface CampaignMetrics {
  delivered?: number;
  failed?: number;
  skipped_cap?: number;
  clicks?: number;
  conversions?: number;
  estimated_revenue_paise?: number;
}

export interface Campaign {
  id: string;
  name: string;
  channel: MarketingChannel;
  target_segment: string;
  target_count: number;
  sent_count: number;
  failed_count: number;
  status: "draft" | "scheduled" | "sent" | "partial" | "failed";
  subject: string | null;
  message_body: string;
  template_id?: string | null;
  coupon_id?: string | null;
  coupon_code?: string | null;
  dlt_template_id?: string | null;
  scheduled_at: string | null;
  queued_at?: string | null;
  sent_at: string | null;
  metrics: CampaignMetrics | null;
  dispatch_summary?: {
    sent?: number;
    failed?: number;
    skipped?: number;
    target_count?: number;
    status?: string;
    queued?: boolean;
  } | null;
  created_at: string;
  updated_at?: string;
}

export interface CampaignDispatchResult {
  id: string;
  status: string;
  sent_count: number;
  failed_count: number;
  skipped_cap: number;
  target_count: number;
  metrics: CampaignMetrics | null;
}

export interface CampaignRecipient {
  id: string;
  campaign_id: string;
  customer_id: string | null;
  recipient_name: string | null;
  channel: MarketingChannel;
  destination: string;
  status: "queued" | "sent" | "failed" | "clicked" | "converted";
  error_message: string | null;
  tracking_token: string;
  sent_at: string | null;
  clicked_at: string | null;
  converted_order_id: string | null;
  revenue_paise: number;
  created_at: string;
}

export interface TestSendResult {
  sent: boolean;
  channel: MarketingChannel;
  recipient: string;
  preview_text: string;
  message: string;
}

export type SegmentCriteriaKey =
  | "all_customers"
  | "online_buyers"
  | "vip"
  | "frequent"
  | "inactive"
  | "new_customers"
  | "khata"
  | "loyalty_tier";

export interface SegmentRules {
  criteria?: string;
  type?: string;
  min_spend_paise?: number;
  min_spend_rupees?: number;
  min_loyalty_points?: number;
  min_orders?: number;
  inactive_days?: number;
  days_since_last_order?: number;
  new_days?: number;
  days?: number;
  tier?: string;
  purchased_online?: boolean;
  [key: string]: unknown;
}

export interface MarketingSegment {
  id: string;
  name: string;
  description: string | null;
  estimated_count: number;
  rules: SegmentRules;
  created_at: string;
  updated_at?: string;
}

export interface SegmentPreviewMember {
  customer_id: string | null;
  name: string;
  contact: string;
  phone: string | null;
  email: string | null;
  loyalty_points: number;
}

export interface SegmentPreviewResponse {
  segment_id: string;
  name: string;
  total: number;
  sample: SegmentPreviewMember[];
}

export interface MarketingTemplateMeta {
  dlt_template_id?: string | null;
  sender_id?: string | null;
  header_type?: string | null;
  header_text?: string | null;
  button_text?: string | null;
  cta_url?: string | null;
  buttons?: Array<{ type: string; text: string; url?: string }>;
  meta_status?: string | null;
  header_image_url?: string | null;
  [key: string]: unknown;
}

export interface MarketingTemplate {
  id: string;
  channel: MarketingChannel;
  name: string;
  category: string;
  subject: string | null;
  content: string;
  variables: string[];
  meta_payload: MarketingTemplateMeta | null;
  is_active?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface MarketingAutomation {
  id: string;
  trigger_key: "welcome_new_customer" | "winback_30d" | "post_purchase_thank_you" | string;
  name: string;
  channel: MarketingChannel;
  is_enabled: boolean;
  delay_hours: number;
  inactivity_days: number;
  coupon_id: string | null;
  coupon_code: string | null;
  subject: string | null;
  message_body: string;
  sent_count: number;
  last_run_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface MarketingGuardrails {
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  daily_cap_per_customer: number;
  auto_append_optout: boolean;
  track_clicks: boolean;
  attribution_window_days: number;
}

export interface MarketingOverviewResponse {
  stats: {
    total_campaigns: number;
    total_messages_sent: number;
    total_emails_sent: number;
    total_whatsapp_sent: number;
    total_sms_sent: number;
    failed_messages: number;
    delivery_rate_pct: number;
    total_clicks: number;
    total_conversions: number;
    attributed_revenue_paise: number;
    total_audience_reach: number;
    online_customers_count: number;
  };
  chart_data: Array<{
    month: string;
    sms: number;
    email: number;
    whatsapp: number;
  }>;
  campaigns_by_status: {
    sent: number;
    scheduled: number;
    draft: number;
    failed: number;
  };
  recent_campaigns: Campaign[];
  automations: MarketingAutomation[];
  channels: ChannelStatusMap;
}

export interface AnalyticsChannelRow {
  channel: string;
  key: MarketingChannel;
  sent: number;
  failed: number;
  clicks: number;
  conversions: number;
  revenue_paise: number;
}

export interface AnalyticsTrendRow {
  date: string;
  sent: number;
  clicks: number;
  conversions: number;
  revenue_rupees: number;
}

export interface AnalyticsCampaignRow {
  id: string;
  name: string;
  channel: MarketingChannel;
  status: string;
  target_segment: string;
  coupon_code: string | null;
  sent_at: string | null;
  sent_count: number;
  failed_count: number;
  delivery_rate_pct: number;
  clicks: number;
  ctr_pct: number;
  conversions: number;
  conversion_rate_pct: number;
  revenue_paise: number;
}

export interface MarketingAnalyticsResponse {
  range: { from: string; to: string };
  summary: {
    campaigns_count: number;
    total_sent: number;
    total_failed: number;
    delivery_rate_pct: number;
    total_clicks: number;
    avg_ctr_pct: number;
    total_conversions: number;
    conversion_rate_pct: number;
    total_revenue_paise: number;
  };
  channels: AnalyticsChannelRow[];
  trend: AnalyticsTrendRow[];
  campaigns: AnalyticsCampaignRow[];
}

export interface MarketingSettingsResponse {
  guardrails: MarketingGuardrails;
  channels: ChannelStatusMap;
  automations: MarketingAutomation[];
}

export interface ChannelTestConnectionResult {
  connected: boolean;
  channel: MarketingChannel;
  status: string;
  sender: string | null;
  message: string;
}

export interface StoreCoupon {
  id: string;
  code: string;
  kind: "percent" | "fixed";
  value: number;
  description?: string;
  min_order_rupees?: number;
  max_discount_rupees?: number;
  status: string;
  max_redemptions: number | null;
  redeemed_count: number;
  expires_at: string | null;
}

export interface ApiEnvelope<T> {
  data: T;
  meta?: {
    request_id?: string;
    [key: string]: unknown;
  };
  error?: null | {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
    request_id?: string;
  };
}

export class MarketingApiError extends Error {
  status: number;
  code?: string;
  requestId?: string;

  constructor(message: string, status: number, code?: string, requestId?: string) {
    super(message);
    this.name = "MarketingApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function extractErrorMessage(json: unknown, status: number): {
  message: string;
  code?: string;
  requestId?: string;
} {
  if (json && typeof json === "object") {
    const record = json as Record<string, unknown>;
    const errObj = record.error as Record<string, unknown> | undefined;
    const metaObj = record.meta as Record<string, unknown> | undefined;

    if (errObj && typeof errObj === "object") {
      const msg = typeof errObj.message === "string" ? errObj.message : undefined;
      const code = typeof errObj.code === "string" ? errObj.code : undefined;
      const requestId =
        typeof errObj.request_id === "string"
          ? errObj.request_id
          : typeof metaObj?.request_id === "string"
            ? metaObj.request_id
            : undefined;
      if (msg) return { message: msg, code, requestId };
    }

    const validationErrors = record.errors as Record<string, unknown> | undefined;
    if (validationErrors && typeof validationErrors === "object") {
      for (const val of Object.values(validationErrors)) {
        if (Array.isArray(val) && typeof val[0] === "string") {
          return { message: val[0], code: "validation.failed" };
        }
      }
    }

    if (typeof record.message === "string" && record.message.trim() !== "") {
      return { message: record.message };
    }
  }

  return { message: `Request failed with status ${status}` };
}

export async function marketingFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<ApiEnvelope<T>> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-XSRF-TOKEN": xsrfToken(),
  };

  if (init?.body && !(init.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (init?.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (Array.isArray(init.headers)) {
      for (const [key, value] of init.headers) {
        headers[key] = value;
      }
    } else {
      Object.assign(headers, init.headers);
    }
  }

  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers,
  });

  const json = await res.json().catch(() => null);

  if (!res.ok || (json && typeof json === "object" && "error" in json && json.error)) {
    const parsed = extractErrorMessage(json, res.status);
    throw new MarketingApiError(parsed.message, res.status, parsed.code, parsed.requestId);
  }

  if (json && typeof json === "object" && "data" in json) {
    return json as ApiEnvelope<T>;
  }

  return { data: json as T };
}

export function formatInrFromPaise(paise: number): string {
  const rupees = (Number(paise) || 0) / 100;
  const hasDecimals = Math.abs(rupees % 1) > 0.001;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: hasDecimals ? 2 : 0,
  })}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function toIsoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatCouponDiscount(coupon: StoreCoupon): string {
  if (coupon.kind === "percent") {
    return `${coupon.value}% off`;
  }
  return `₹${coupon.value.toLocaleString("en-IN")} off`;
}

export function mapCampaignStatusBadge(status: string): { status: string; label: string } {
  switch (status.toLowerCase()) {
    case "sent":
      return { status: "delivered", label: "Sent" };
    case "partial":
      return { status: "partial", label: "Partial" };
    case "scheduled":
      return { status: "delivery_date_set", label: "Scheduled" };
    case "failed":
      return { status: "failed", label: "Failed" };
    default:
      return { status: "draft", label: "Draft" };
  }
}

export function mapRecipientStatusBadge(status: string): { status: string; label: string } {
  switch (status.toLowerCase()) {
    case "converted":
      return { status: "completed", label: "Converted" };
    case "clicked":
      return { status: "confirmed", label: "Clicked" };
    case "sent":
      return { status: "delivered", label: "Delivered" };
    case "failed":
      return { status: "failed", label: "Failed" };
    default:
      return { status: "pending", label: "Queued" };
  }
}

export function mapWhatsAppMetaStatus(raw?: string | null): { status: string; label: string } {
  const key = (raw || "draft").toLowerCase().trim();
  if (key === "approved") {
    return { status: "completed", label: "Approved" };
  }
  if (key === "pending" || key === "pending_meta" || key === "in_review") {
    return { status: "pending", label: "Pending Meta" };
  }
  if (key === "rejected") {
    return { status: "rejected", label: "Rejected" };
  }
  return { status: "draft", label: "Draft" };
}

export const MARKETING_VARIABLES = [
  "{{customer_name}}",
  "{{store_name}}",
  "{{store_url}}",
  "{{coupon_code}}",
  "{{points_balance}}",
] as const;

export function interpolatePreviewText(
  template: string,
  opts?: { couponCode?: string; storeName?: string; customerName?: string },
): string {
  const vars: Record<string, string> = {
    customer_name: opts?.customerName || "Aarav Sharma",
    store_name: opts?.storeName || "Your Retail Store",
    store_url: "https://store.example.com",
    coupon_code: opts?.couponCode || "WELCOME10",
    discount_code: opts?.couponCode || "WELCOME10",
    points_balance: "250",
  };
  let result = template;
  for (const [k, v] of Object.entries(vars)) {
    result = result.replaceAll(`{{${k}}}`, v).replaceAll(`{{ ${k} }}`, v);
  }
  return result;
}

/**
 * Strips scripts, iframes, embeds, event handlers, and unsafe URLs before rendering
 * email HTML inside a sandboxed preview iframe (`sandbox=""`).
 */
export function buildSafeEmailPreviewDoc(rawHtml: string, headerImageUrl?: string | null): string {
  const trimmed = (rawHtml || "").trim();
  const looksHtml = /<\s*(p|div|table|h1|h2|h3|h4|br|a|strong|b|ul|li|span|img|section|hr)\b/i.test(
    trimmed,
  );

  let bodyHtml = trimmed;
  if (!looksHtml) {
    bodyHtml = trimmed
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\n", "<br />");
  } else {
    bodyHtml = bodyHtml
      .replace(/<\s*(script|iframe|object|embed|form|style|link|meta|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
      .replace(/<\s*(script|iframe|object|embed|form|link|meta)\b[^>]*\/?>/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1="#"');
  }

  const safeHeaderImg =
    headerImageUrl && /^https?:\/\//i.test(headerImageUrl.trim())
      ? `<div style="margin-bottom:16px;border-radius:12px;overflow:hidden;"><img src="${headerImageUrl.trim().replaceAll('"', "&quot;")}" alt="Campaign banner" style="width:100%;max-height:200px;object-fit:cover;display:block;" /></div>`
      : "";

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; background: #ffffff; color: #0f172a; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.6; }
  img { max-width: 100%; height: auto; }
  a { color: #6d28d9; }
  h1, h2, h3 { margin-top: 0; color: #0f172a; }
</style>
</head>
<body>
${safeHeaderImg}
${bodyHtml || '<p style="color:#64748b;">Write your email HTML or plain-text content to preview it here.</p>'}
</body>
</html>`;
}

export function stripHtmlToPlainText(raw: string): string {
  return (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&rarr;/gi, "→")
    .replace(/\s+/g, " ")
    .trim();
}

"use client";

import { Check, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { extractApiError, isUnlimitedAiCredits, safeParseJson } from "@/lib/ai-helpers";

const STYLE_PRESETS = [
  { id: "clean_catalog", label: "Clean Studio", desc: "Pure white background" },
  { id: "minimal_icon", label: "Minimal Pastel", desc: "Soft neutral backdrop" },
  { id: "lifestyle_warm", label: "Warm Lifestyle", desc: "Natural daylight surface" },
  { id: "premium_dark", label: "Premium Dark", desc: "Dramatic slate studio" },
  { id: "vibrant_fresh", label: "Vibrant Fresh", desc: "Bright retail display" },
] as const;

function csrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function EntityAiImageModal({
  open,
  entityType,
  entityId,
  entityName,
  context,
  onApplied,
  onCreditsUpdated,
  onClose,
}: {
  open: boolean;
  entityType: "product" | "category" | "subcategory" | "brand";
  entityId?: string;
  entityName: string;
  context?: string;
  onApplied: (imageUrl: string) => void;
  onCreditsUpdated?: (credits: number, unlimited?: boolean) => void;
  onClose: () => void;
}) {
  const [stylePreset, setStylePreset] = useState<string>("minimal_icon");
  const [customPrompt, setCustomPrompt] = useState<string>("");
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    id: string;
    preview_url: string;
    provider?: string;
    model?: string;
    credits_left?: number | null;
    unlimited?: boolean;
  } | null>(null);

  useEffect(() => {
    setPreview(null);
    setError(null);
    setCustomPrompt("");
  }, [open, entityId, entityName]);

  if (!open) return null;

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/ai/generate-image", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          entity_type: entityType,
          entity_id: entityId || null,
          name: entityName,
          context: context || null,
          style_preset: stylePreset,
          custom_prompt: customPrompt.trim() || null,
        }),
      });
      const b = await safeParseJson<{
        data?: {
          id?: string;
          preview_url?: string;
          image_url?: string;
          url?: string;
          provider?: string;
          model?: string;
          credits_left?: number | null;
          unlimited?: boolean;
        };
        error?: { message?: string };
        message?: string;
      }>(res);
      const previewUrl = b?.data?.preview_url || b?.data?.image_url || b?.data?.url;
      if (!res.ok || !b?.data?.id || !previewUrl) {
        setError(
          extractApiError(
            b,
            res.status,
            "AI image generation failed. Ensure Super Admin AI Settings has a Gemini or OpenAI key.",
          ),
        );
        return;
      }
      const unlimited = isUnlimitedAiCredits(b.data.credits_left, b.data.unlimited);
      setPreview({
        id: String(b.data.id),
        preview_url: String(previewUrl),
        provider: b.data.provider,
        model: b.data.model,
        credits_left: typeof b.data.credits_left === "number" ? b.data.credits_left : null,
        unlimited,
      });
      if (typeof b.data.credits_left === "number") {
        onCreditsUpdated?.(b.data.credits_left, unlimited);
      }
    } catch {
      setError("Network error while generating AI image.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleApply() {
    if (!preview) return;
    setApplying(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/ai/generate-image/${encodeURIComponent(preview.id)}/apply`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({ entity_id: entityId || null }),
      });
      const b = await safeParseJson<{
        data?: { image_url?: string; preview_url?: string; url?: string };
        error?: { message?: string };
        message?: string;
      }>(res);
      const appliedUrl = b?.data?.image_url || b?.data?.preview_url || b?.data?.url || preview.preview_url;
      if (!res.ok || !appliedUrl) {
        setError(extractApiError(b, res.status, "Could not apply generated image."));
        return;
      }
      onApplied(appliedUrl);
      setPreview(null);
      onClose();
    } catch {
      setError("Network error while applying generated image. Please try again.");
    } finally {
      setApplying(false);
    }
  }

  async function handleReject() {
    if (preview) {
      await fetch(`/api/v1/ai/generate-image/${preview.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
      }).catch(() => {});
    }
    setPreview(null);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Wand2 className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-ink">
                AI Image Studio — <span className="capitalize">{entityType}</span>
              </h3>
              <p className="text-xs text-muted">
                Powered by Super Admin AI · Generating visual for <strong>{entityName}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI image studio"
            title="Close AI image studio"
            className="rounded-lg p-1 text-muted hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Style Presets */}
        <div>
          <p className="mb-1.5 text-xs font-semibold text-ink">Visual Style</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {STYLE_PRESETS.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStylePreset(st.id)}
                className={`rounded-xl border p-2.5 text-left transition cursor-pointer ${
                  stylePreset === st.id
                    ? "border-accent bg-accent-soft/60 text-accent"
                    : "border-line bg-bg/40 text-ink hover:border-accent/40"
                }`}
              >
                <p className="text-xs font-bold">{st.label}</p>
                <p className="text-[10.5px] opacity-80">{st.desc}</p>
              </button>
            ))}
          </div>
        </div>

        <label className="block text-xs font-semibold text-ink">
          Optional Art Direction
          <input
            type="text"
            value={customPrompt}
            onChange={(e) => setCustomPrompt(e.target.value)}
            placeholder="e.g. top-down flat lay, ceramic bowl, festive accent..."
            className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs font-normal text-ink outline-none focus:border-accent"
          />
        </label>

        {error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            {error}
          </div>
        ) : null}

        {/* Preview Stage */}
        {preview ? (
          <div className="space-y-3 rounded-2xl border border-line bg-bg/50 p-4">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>Preview ({preview.provider} / {preview.model})</span>
              {preview.unlimited || isUnlimitedAiCredits(preview.credits_left, preview.unlimited) ? (
                <span>Credits: <strong>Unlimited</strong></span>
              ) : typeof preview.credits_left === "number" ? (
                <span>Credits left: <strong>{preview.credits_left.toLocaleString("en-IN")}</strong></span>
              ) : null}
            </div>
            <img
              src={preview.preview_url}
              alt={entityName}
              className="mx-auto h-52 w-52 rounded-xl border border-line object-cover shadow-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleReject()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Reject
              </button>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${generating ? "animate-spin" : ""}`} /> Regenerate
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={() => void handleApply()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" /> {applying ? "Applying..." : "Accept & Save"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="h-9 rounded-xl border border-line px-4 text-xs font-semibold text-ink cursor-pointer">
              Cancel
            </button>
            <button
              type="button"
              disabled={generating || !entityName.trim()}
              onClick={() => void handleGenerate()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {generating ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
              {generating ? "Generating..." : "Generate Preview (5 credits)"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

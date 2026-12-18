"use client";

import { Lock, ShieldCheck, X } from "lucide-react";
import { useState } from "react";

export function PinVerificationModal({
  open,
  title,
  description,
  blocking = false,
  error,
  busy = false,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  blocking?: boolean;
  error?: string | null;
  busy?: boolean;
  onSubmit: (pin: string) => void | Promise<void>;
  onCancel?: () => void;
}) {
  const [pin, setPin] = useState("");

  if (!open) return null;

  function handleDigit(d: string) {
    if (pin.length < 6) setPin((p) => p + d);
  }

  function handleBackspace() {
    setPin((p) => p.slice(0, -1));
  }

  function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (pin.length < 4 || busy) return;
    void onSubmit(pin);
    setPin("");
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-900 text-white">
              {blocking ? <Lock size={18} /> : <ShieldCheck size={18} />}
            </span>
            <div>
              <h3 className="text-[15px] font-bold text-slate-900">{title}</h3>
              <p className="mt-0.5 text-[12px] text-slate-500">{description}</p>
            </div>
          </div>
          {!blocking && onCancel && (
            <button
              type="button"
              onClick={() => {
                setPin("");
                onCancel();
              }}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mt-5">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="Enter 4–6 digit POS PIN"
            className="h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 text-center font-mono text-xl tracking-[0.4em] text-slate-900 outline-none focus:border-accent focus:bg-white"
          />
          {error && (
            <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-center text-xs font-medium text-rose-700">
              {error}
            </div>
          )}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9", "Clear", "0", "⌫"].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                if (key === "Clear") setPin("");
                else if (key === "⌫") handleBackspace();
                else handleDigit(key);
              }}
              className="h-11 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 active:scale-95"
            >
              {key}
            </button>
          ))}
        </div>

        <div className="mt-5 flex items-center gap-2">
          {!blocking && onCancel && (
            <button
              type="button"
              onClick={() => {
                setPin("");
                onCancel();
              }}
              className="h-11 flex-1 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={pin.length < 4 || busy}
            className="h-11 flex-1 rounded-xl bg-accent text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
          >
            {busy ? "Verifying..." : blocking ? "Unlock POS" : "Authorize"}
          </button>
        </div>
      </form>
    </div>
  );
}

const tokenTones = {
  orange: "bg-[#f97316]",
  violet: "bg-[#7c3aed]",
  emerald: "bg-[#16a34a]",
  sky: "bg-[#0284c7]",
  rose: "bg-[#e11d48]",
  slate: "bg-[#64748b]",
} as const;

export type TokenTone = keyof typeof tokenTones;

/** Status-colored token box that sits immediately left of an order number. */
export function TokenMark({ token, tone = "violet" }: { token?: string | null; tone?: TokenTone }) {
  if (!token) return null;
  return (
    <span className={`inline-flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl leading-none text-white ${tokenTones[tone]}`}>
      <span className="text-[8px] font-bold uppercase tracking-wide text-white/85">Token</span>
      <span className="mt-0.5 text-[16px] font-extrabold leading-none">{token}</span>
    </span>
  );
}

"use client";

export function RetailerCardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading purchase orders">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="flex flex-col justify-between rounded-[18px] border border-line bg-surface p-5 shadow-2xs animate-pulse"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 rounded-md bg-surface-muted dark:bg-slate-800" />
              <div className="h-6 w-24 rounded-full bg-surface-muted dark:bg-slate-800" />
            </div>
            <div className="h-4 w-48 rounded-md bg-surface-muted dark:bg-slate-800" />
            <div className="h-8 w-full rounded-md bg-surface-muted dark:bg-slate-800" />
            <div className="flex gap-8">
              <div className="h-10 w-20 rounded-md bg-surface-muted dark:bg-slate-800" />
              <div className="h-10 w-20 rounded-md bg-surface-muted dark:bg-slate-800" />
            </div>
            <div className="h-9 w-full rounded-[10px] bg-surface-muted dark:bg-slate-800" />
          </div>
          <div className="mt-4 flex items-center gap-2.5">
            <div className="h-10 flex-1 rounded-[12px] bg-surface-muted dark:bg-slate-800" />
            <div className="size-10 rounded-[12px] bg-surface-muted dark:bg-slate-800" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SupplierPipelineSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-4" aria-busy="true" aria-label="Loading supplier purchase orders">
      {Array.from({ length: 4 }).map((_, col) => (
        <div key={col} className="space-y-3 animate-pulse">
          <div className="flex items-center justify-between px-1">
            <div className="h-5 w-24 rounded-md bg-surface-muted dark:bg-slate-800" />
            <div className="size-6 rounded-full bg-surface-muted dark:bg-slate-800" />
          </div>
          {Array.from({ length: 2 }).map((_, c) => (
            <div key={c} className="space-y-3 rounded-[18px] border border-line bg-surface p-5">
              <div className="flex items-center justify-between">
                <div className="h-5 w-24 rounded-md bg-surface-muted dark:bg-slate-800" />
                <div className="h-5 w-16 rounded-full bg-surface-muted dark:bg-slate-800" />
              </div>
              <div className="h-4 w-36 rounded-md bg-surface-muted dark:bg-slate-800" />
              <div className="h-7 w-24 rounded-md bg-surface-muted dark:bg-slate-800" />
              <div className="flex gap-2 pt-2">
                <div className="h-10 flex-1 rounded-[12px] bg-surface-muted dark:bg-slate-800" />
                <div className="size-10 rounded-[12px] bg-surface-muted dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function PoTableSkeleton({ columns = 10, rows = 6 }: { columns?: number; rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="animate-pulse">
          {Array.from({ length: columns }).map((__, c) => (
            <td key={c} className="px-4 py-4">
              <div className="h-4 w-full max-w-[110px] rounded bg-surface-muted dark:bg-slate-800" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

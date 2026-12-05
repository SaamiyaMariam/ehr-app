type LoadingProps = { label?: string; className?: string };

export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`ui-spinner ${className}`} aria-hidden="true" />;
}

export function LoadingState({ label = "Loading", className = "" }: LoadingProps) {
  return (
    <div role="status" className={`ui-loading ${className}`}>
      <span className="ui-loading-mark" aria-hidden="true"><Spinner /></span>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function PendingLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center justify-center gap-2" aria-live="polite">
      <Spinner className="ui-spinner-small" />
      {children}
    </span>
  );
}

export function TableSkeleton({ label = "Loading records", className = "", rows = 4 }: LoadingProps & { rows?: number }) {
  return (
    <div role="status" className={`ui-table-skeleton ${className}`}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        <div className="ui-skeleton-row ui-skeleton-row-heading">
          <span className="ui-skeleton h-3 w-3/5" />
          <span className="ui-skeleton h-3 w-1/2" />
          <span className="ui-skeleton h-3 w-2/5" />
          <span className="flex justify-end text-slate-600"><Spinner className="ui-spinner-small" /></span>
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="ui-skeleton-row">
            <span className={`ui-skeleton h-3 ${i % 2 ? "w-3/4" : "w-full"}`} />
            <span className="ui-skeleton h-3 w-3/5" />
            <span className={`ui-skeleton h-3 ${i % 2 ? "w-full" : "w-2/3"}`} />
            <span className="ui-skeleton ml-auto h-6 w-12 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton({ label = "Loading dashboard", className = "", count = 6, variant = "metric" }: LoadingProps & { count?: number; variant?: "metric" | "module" }) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={`ui-card p-6 ${variant === "module" ? "module-card" : "min-h-36"}`}>
            {variant === "module" && <span className="ui-skeleton mb-7 h-11 w-11 rounded-xl" />}
            <span className="ui-skeleton block h-4 w-2/5" />
            <span className={`ui-skeleton mt-4 block ${variant === "module" ? "h-3 w-4/5" : "h-8 w-1/4"}`} />
            {variant === "metric" && <span className="ui-skeleton mt-3 block h-3 w-3/5" />}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ValueSkeleton({ label = "Loading balance" }: { label?: string }) {
  return <span role="status" className="inline-block align-middle"><span className="sr-only">{label}</span><span aria-hidden="true" className="ui-skeleton block h-7 w-24" /></span>;
}

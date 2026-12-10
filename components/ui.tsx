"use client";

export function Notice({ children }: { children: React.ReactNode }) {
  return <div className="card p-6 text-sm text-muted">{children}</div>;
}

export function Stat({ label, value, mark, hint }: {
  label: string; value: React.ReactNode; mark?: "long" | "short"; hint?: string;
}) {
  return (
    <div className="card px-5 py-4">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {mark && <span className={`h-2 w-2 rounded-full ${mark === "long" ? "bg-long" : "bg-short"}`} />}
        {label}
      </div>
      <div className="num mt-1.5 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** Card with an optional title row. */
export function Panel({ title, right, children, className = "", brand = false }: {
  title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string;
  /** Title on a brand-green block: full height of the bar, only as wide as the text. */
  brand?: boolean;
}) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      {title && (
        brand ? (
          // Green block the full height of the bar, only as wide as the title.
          <div className="flex flex-wrap items-stretch justify-between border-b border-line">
            <h2 className="flex items-center bg-brand px-5 py-3.5 text-sm font-semibold text-white">{title}</h2>
            {right && <div className="flex items-center px-5 py-2">{right}</div>}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
            <h2 className="text-sm font-semibold">{title}</h2>
            {right}
          </div>
        )
      )}
      {children}
    </section>
  );
}

export function Th({ children, left }: { children: React.ReactNode; left?: boolean }) {
  return (
    <th className={`bg-surface-2 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${left ? "text-left" : "text-right"}`}>
      {children}
    </th>
  );
}
export function Td({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <td className={`num px-3 py-2.5 text-right whitespace-nowrap ${muted ? "text-muted" : ""}`}>{children}</td>;
}

export function Select({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: [string, string][];
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs font-medium text-muted">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="h-9 rounded-full border border-line bg-surface px-3 text-sm text-fg outline-none focus:border-fg/40">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

/** Row of pill toggles (filters). */
export function Pills<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: { id: T; label: string }[];
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-full border border-line bg-surface-2 p-1 w-fit">
      {options.map((o) => (
        <button key={o.id} onClick={() => onChange(o.id)}
          className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            value === o.id ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

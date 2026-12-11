// The Alerts board's columns, shared by every section (watchlist, entries, watching, closed).
// The table always fits its card: narrow screens drop columns instead of scrolling sideways
// (Entry moves under Status, Risk Management under Profit).
import { pct, price } from "@/lib/format";

export type Col = "time" | "symbol" | "price" | "status" | "entry" | "stop" | "target" | "rr" | "profit" | "risk";
const SHOW: Record<Col, string> = {
  time: "", symbol: "", price: "hidden sm:table-cell", status: "", entry: "hidden md:table-cell",
  stop: "hidden lg:table-cell", target: "hidden lg:table-cell", rr: "hidden lg:table-cell", profit: "", risk: "hidden xl:table-cell",
};
const WIDTH: Record<Col, string> = {
  // Widths count on wide screens (fixed layout); below lg the table sizes columns to their content.
  // Status fits its longest one-line label (★ 3 TOP TRADERS) and the number columns share one width, so the gaps match.
  time: "lg:w-[84px]", symbol: "min-w-[110px]", price: "lg:w-[100px]", status: "lg:w-[156px]", entry: "lg:w-[108px]",
  stop: "lg:w-[108px]", target: "lg:w-[108px]", rr: "lg:w-[60px]", profit: "lg:w-[84px]", risk: "w-[210px]",
};
const LEFT: Partial<Record<Col, boolean>> = { time: true, symbol: true, status: true, risk: true };
export const BOARD_COLS = 10;

/** Column widths live on the header cells: a hidden <col> still takes its slot in Chrome's fixed layout. */
export function BoardCols() {
  return null;
}

const LABEL: Record<Col, string> = {
  time: "Time", symbol: "Symbol", price: "Price", status: "Status", entry: "Entry", stop: "Stop", target: "Target",
  rr: "R:R", profit: "Profit", risk: "Risk Management",
};
/** Sorting by Profit: off (the section's own order), best first, worst first. */
export type ProfitSort = "off" | "desc" | "asc";
export const nextSort = (s: ProfitSort): ProfitSort => (s === "off" ? "desc" : s === "desc" ? "asc" : "off");

/** Column headers; with `sort`, the Profit header is a button that cycles best first → worst first → off. */
export function BoardHead({ sort }: { sort?: { dir: ProfitSort; onToggle: () => void } } = {}) {
  return (
    <thead>
      <tr className="border-b border-line">
        {(Object.keys(SHOW) as Col[]).map((c) => (
          <th key={c} aria-sort={c === "profit" && sort ? (sort.dir === "desc" ? "descending" : sort.dir === "asc" ? "ascending" : "none") : undefined}
            className={`${SHOW[c]} ${WIDTH[c]} bg-surface-2 px-2 py-2.5 text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap sm:px-3 ${LEFT[c] ? "text-left" : "text-right"}`}>
            {c === "profit" && sort
              ? <button type="button" onClick={sort.onToggle} title="Sort by profit: best first, worst first, off"
                  className={`inline-flex items-center gap-1 uppercase tracking-wide hover:text-brand ${sort.dir !== "off" ? "text-brand" : ""}`}>
                  {LABEL[c]}<span aria-hidden>{sort.dir === "desc" ? "↓" : sort.dir === "asc" ? "↑" : "↕"}</span>
                </button>
              : LABEL[c]}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** One cell of a board row, shown or hidden with its column. */
export function C({ col, children, muted, className = "" }: { col: Col; children?: React.ReactNode; muted?: boolean; className?: string }) {
  return (
    <td className={`${SHOW[col]} num px-2 py-2.5 whitespace-nowrap sm:px-3 ${LEFT[col] ? "text-left" : "text-right"} ${muted ? "text-muted" : ""} ${className}`}>
      {children}
    </td>
  );
}

/** When the row started (entry, or when it went on watch): date over time, like the signal history. */
export function TimeCell({ t, title }: { t: number | null | undefined; title?: string }) {
  if (!t) return <C col="time" muted>—</C>;
  const d = new Date(t);
  return (
    <C col="time" className="text-[11px] leading-tight text-muted">
      <span title={title ?? d.toLocaleString("en-US")}>
        <span className="block font-semibold text-fg">{d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        {d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}
      </span>
    </C>
  );
}

/** Price, with the 24h change under it. */
export function PriceCell({ px, prev }: { px: number | null | undefined; prev: number | null | undefined }) {
  const day = px && prev ? px / prev - 1 : null;
  return (
    <C col="price" className="leading-tight">
      <span className="block">{price(px ?? null)}</span>
      <span className={`text-[11px] ${day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}`}>{pct(day, 2)}</span>
    </C>
  );
}

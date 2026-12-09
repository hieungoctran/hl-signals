import Link from "next/link";
import { CoinName } from "@/components/coin";
import type { CoinRow } from "@/lib/queries";
import { lean, pct, price, usd } from "@/lib/format";
import { isStock } from "@/lib/markets";

/** Coins where enough top traders agree to call it a signal, strongest first. */
export function pickSignals(coins: CoinRow[], minTraders: number, limit = 6): CoinRow[] {
  return coins
    .filter((c) => c.long_count + c.short_count >= minTraders && Math.abs(c.bias) >= 0.3)
    .sort((a, b) => Math.abs(b.bias) - Math.abs(a.bias) || (b.long_count + b.short_count) - (a.long_count + a.short_count))
    .slice(0, limit);
}

/** One consensus signal as an action card: side, how many agree, where they got in, how much is on it. */
export function SignalCard({ c, compact = false }: { c: CoinRow; compact?: boolean }) {
  const n = c.long_count + c.short_count;
  const side = c.bias >= 0 ? "long" : "short";
  const agree = side === "long" ? c.long_count : c.short_count;
  const entry = side === "long" ? c.long_entry : c.short_entry;
  const onSide = side === "long" ? c.long_ntl : c.short_ntl;
  const vsEntry = entry && c.mark_px ? c.mark_px / entry - 1 : null;
  const chg = c.mark_px && c.prev_day_px ? c.mark_px / c.prev_day_px - 1 : null;
  const label = lean(c.bias, n).label.replace(/ (long|short)$/, "");
  const d1h = c.bias_1h === null ? null : (c.bias - c.bias_1h) * 100;

  return (
    <Link href={`/app/coin/${encodeURIComponent(c.coin)}`}
      className="card block p-5 transition-transform hover:-translate-y-0.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CoinName coin={c.coin} size="lg" className="text-2xl font-extrabold tracking-tight" />
          <SidePill side={side} />
        </div>
        <div className="text-right">
          <div className="num text-sm font-medium">{price(c.mark_px)}</div>
          <div className="num text-xs text-muted">{pct(chg)} 24h</div>
        </div>
      </div>
      <p className="mt-1.5 text-sm text-muted">
        <span className="font-semibold text-fg">{agree} of {n}</span> top traders are {side} · {label} consensus
        {isStock(c.coin) ? " · US stock" : ""}
      </p>
      {!compact && (
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Tile label="Their avg entry" value={price(entry)} />
          <Tile label="Price vs entry" value={pct(vsEntry)} />
          <Tile label={`$ ${side}`} value={usd(onSide)} />
        </div>
      )}
      <div className="mt-4 flex items-center gap-3">
        <ConsensusBar bias={c.bias} />
        <span className="num text-xs font-semibold">{c.bias > 0 ? "+" : ""}{(c.bias * 100).toFixed(0)}</span>
        {d1h !== null && Math.abs(d1h) >= 1 && (
          <span className="num text-xs text-muted">{d1h > 0 ? "+" : ""}{d1h.toFixed(0)} in 1h</span>
        )}
      </div>
    </Link>
  );
}

export function SidePill({ side, size = "md" }: { side: "long" | "short"; size?: "sm" | "md" }) {
  const cls = side === "long" ? "bg-long/10 text-long" : "bg-short/10 text-short";
  const pad = size === "sm" ? "px-1.5 py-0 text-[10px]" : "px-2 py-0.5 text-xs";
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md font-bold ${pad} ${cls}`}>
      {side === "long" ? "▲ LONG" : "▼ SHORT"}
    </span>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="num text-sm font-semibold">{value}</div>
    </div>
  );
}

/** Centred −100…+100 bar. */
export function ConsensusBar({ bias, className = "flex-1" }: { bias: number; className?: string }) {
  const w = Math.min(Math.abs(bias), 1) * 50;
  return (
    <div className={`relative h-1.5 rounded-full bg-neutral ${className}`}>
      <div className="absolute -top-1 -bottom-1 left-1/2 w-px bg-muted/60" />
      <div className={`absolute h-full ${bias >= 0 ? "bg-long rounded-r-full" : "bg-short rounded-l-full"}`}
        style={bias >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />
    </div>
  );
}

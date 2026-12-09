import { lean } from "@/lib/format";
import { ConsensusBar } from "./signal-card";

/** Long vs short split: two segments with a 2px gap, percentages on both ends. */
export function SplitBar({ long, short, className = "", fmt = String }: {
  long: number; short: number; className?: string; fmt?: (n: number) => string;
}) {
  const total = long + short;
  const lp = total ? (long / total) * 100 : 50;
  return (
    <div className={`flex items-center gap-2 ${className}`} title={`${fmt(long)} long · ${fmt(short)} short`}>
      <span className="num w-8 text-right text-xs text-long font-semibold">{Math.round(lp)}%</span>
      <div className="flex h-1.5 min-w-16 flex-1 gap-[2px]">
        {long > 0 && <div className="h-full rounded-l-full bg-long" style={{ width: `${lp}%` }} />}
        {short > 0 && <div className="h-full rounded-r-full bg-short" style={{ width: `${100 - lp}%` }} />}
        {total === 0 && <div className="h-full w-full rounded-full bg-neutral" />}
      </div>
      <span className="num w-8 text-xs text-short font-semibold">{Math.round(100 - lp)}%</span>
    </div>
  );
}

/** Weighted bias in [-1, 1] as a centred meter, plus the consensus label. */
export function BiasMeter({ bias, traders, compact = false }: { bias: number; traders: number; compact?: boolean }) {
  const l = lean(bias, traders);
  // In tables the arrow already says long/short, so the label can drop the side.
  const label = compact
    ? (l.side === "none" ? (traders < 3 ? "Few" : "Mixed") : l.label.startsWith("Strong") ? "Strong" : "Lean")
    : l.label;
  return (
    <div className="flex items-center gap-2.5" title={`Weighted consensus ${(bias * 100).toFixed(0)}`}>
      <ConsensusBar bias={bias} className={compact ? "w-14" : "w-20"} />
      <SideBadge side={l.side} label={label} />
    </div>
  );
}

export function SideBadge({ side, label }: { side: "long" | "short" | "none"; label: string }) {
  const cls = side === "long" ? "bg-long/10 text-long"
    : side === "short" ? "bg-short/10 text-short" : "bg-surface-2 text-muted";
  const mark = side === "long" ? "▲" : side === "short" ? "▼" : "•";
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${cls}`}>
      {mark} {label}
    </span>
  );
}

export function Side({ szi }: { szi: number }) {
  return szi > 0
    ? <span className="whitespace-nowrap text-xs font-bold text-long">▲ LONG</span>
    : <span className="whitespace-nowrap text-xs font-bold text-short">▼ SHORT</span>;
}

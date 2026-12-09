"use client";
import { useRef, useState } from "react";
import type { SnapshotRow } from "@/lib/queries";
import { price } from "@/lib/format";

// Layout follows the familiar Coinglass long/short chart (green/red bars around a neutral line, price
// alongside), with price in its own pane above instead of a second y-axis, sharing the time axis.
const W = 1200;
const PAD = { l: 64, r: 16 };
const PRICE = { t: 8, h: 92 };          // price pane
const BARS = { t: 116, h: 150 };        // consensus pane
const AXIS_Y = BARS.t + BARS.h + 18;    // time labels
const H = AXIS_Y + 6;
const MAX_BARS = 96;

type Bucket = { ts: number; bias: number; long: number; short: number; px: number | null };

/** Average snapshots into at most MAX_BARS time buckets so bars stay readable. */
function bucketize(rows: SnapshotRow[]): Bucket[] {
  const t0 = rows[0].ts, t1 = rows[rows.length - 1].ts;
  const size = Math.max(60_000, Math.ceil((t1 - t0 + 60_000) / MAX_BARS / 60_000) * 60_000);
  const out: Bucket[] = [];
  let cur: SnapshotRow[] = [];
  let start = t0;
  const flush = () => {
    if (!cur.length) return;
    const last = cur[cur.length - 1];
    out.push({ ts: start, bias: cur.reduce((a, r) => a + r.bias, 0) / cur.length, long: last.long_count, short: last.short_count, px: last.mark_px });
    cur = [];
  };
  for (const r of rows) {
    if (r.ts >= start + size) { flush(); start = t0 + Math.floor((r.ts - t0) / size) * size; }
    cur.push(r);
  }
  flush();
  return out;
}

const strength = (b: number) => {
  const a = Math.abs(b);
  return a >= 0.6 ? "strongly" : a >= 0.3 ? "leaning" : "split";
};

export function BiasChart({ history }: { history: SnapshotRow[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  if (history.length < 2) {
    return <p className="p-5 text-sm text-muted">History builds up as the worker runs — check back in a few minutes.</p>;
  }
  const data = bucketize(history);
  const t0 = data[0].ts, t1 = data[data.length - 1].ts;
  const step = data.length > 1 ? (W - PAD.l - PAD.r) / data.length : W - PAD.l - PAD.r;
  const x = (i: number) => PAD.l + i * step + step / 2;
  const barW = Math.max(1.5, step - 2);  // 2px surface gap between bars

  const yB = (b: number) => BARS.t + ((1 - b) / 2) * BARS.h;
  const pxs = data.map((d) => d.px).filter((p): p is number => p !== null);
  const lo = Math.min(...pxs), hi = Math.max(...pxs);
  const pad = (hi - lo) * 0.1 || hi * 0.001 || 1;
  const yP = (p: number) => PRICE.t + (1 - (p - (lo - pad)) / (hi - lo + 2 * pad)) * PRICE.h;
  const priceLine = data.map((d, i) => (d.px === null ? "" : `${i && data[i - 1].px !== null ? "L" : "M"}${x(i).toFixed(1)},${yP(d.px).toFixed(1)}`)).join("");

  const span = t1 - t0;
  const fmtT = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.min(data.length - 1, Math.round(f * (data.length - 1))))
    .filter((v, i, a) => a.indexOf(v) === i);

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(data.length - 1, Math.floor((px - PAD.l) / step))));
  };
  const nowB = data[data.length - 1];
  const h = hover === null ? null : data[hover];
  const side = nowB.bias >= 0 ? "long" : "short";

  return (
    <div>
      {/* Header: what this is + where it stands now */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="text-base font-bold tracking-tight">Top traders: long vs short</h2>
          <p className="mt-0.5 max-w-xl text-xs text-muted">
            Bars above the line = top traders lean <b className="text-long">long</b>, below = <b className="text-short">short</b>. Taller bar = more of them agree
            (±100 means all of them; better traders count more). Price on top for comparison.
          </p>
        </div>
        <div className="text-right">
          <div className={`num text-2xl font-bold ${nowB.bias >= 0 ? "text-long" : "text-short"}`}>
            {nowB.bias > 0 ? "+" : ""}{Math.round(nowB.bias * 100)}
          </div>
          <div className="text-xs text-muted">now · {strength(nowB.bias) === "split" ? "split" : `${strength(nowB.bias)} ${side}`}</div>
        </div>
      </div>

      <div className="relative px-2 pb-2 pt-3">
        <div className="mb-1 flex items-center gap-4 px-3 text-xs text-muted">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-long" />Long side</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-short" />Short side</span>
          <span className="flex items-center gap-1.5"><i className="h-0.5 w-3 rounded bg-fg" />Price</span>
          <span className="ml-auto">
            {span < 23 * 3_600_000 ? `Since ${fmtT(t0)} — history is still building toward 24h` : "Last 24 hours"}
          </span>
        </div>
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none select-none"
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
          aria-label={`Top trader consensus is ${Math.round(nowB.bias * 100)} now`}>
          {/* price pane */}
          <text x={PAD.l - 8} y={PRICE.t + 8} textAnchor="end" fontSize="10" fill="var(--text-2)">{price(hi)}</text>
          <text x={PAD.l - 8} y={PRICE.t + PRICE.h} textAnchor="end" fontSize="10" fill="var(--text-2)">{price(lo)}</text>
          <line x1={PAD.l} x2={W - PAD.r} y1={PRICE.t + PRICE.h + 4} y2={PRICE.t + PRICE.h + 4} stroke="var(--border)" />
          <path d={priceLine} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" />

          {/* consensus pane */}
          {[1, 0.5, -0.5, -1].map((v) => (
            <line key={v} x1={PAD.l} x2={W - PAD.r} y1={yB(v)} y2={yB(v)} stroke="var(--border)" strokeDasharray={Math.abs(v) === 1 ? undefined : "2 4"} />
          ))}
          <text x={PAD.l - 8} y={yB(1) + 4} textAnchor="end" fontSize="10" fill="var(--long)" fontWeight="600">All long</text>
          <text x={PAD.l - 8} y={yB(0.5) + 3} textAnchor="end" fontSize="10" fill="var(--text-2)">+50</text>
          <text x={PAD.l - 8} y={yB(0) + 3} textAnchor="end" fontSize="10" fill="var(--text-2)">Split</text>
          <text x={PAD.l - 8} y={yB(-0.5) + 3} textAnchor="end" fontSize="10" fill="var(--text-2)">−50</text>
          <text x={PAD.l - 8} y={yB(-1)} textAnchor="end" fontSize="10" fill="var(--short)" fontWeight="600">All short</text>
          {data.map((d, i) => {
            const top = Math.min(yB(d.bias), yB(0));
            const hgt = Math.max(1, Math.abs(yB(d.bias) - yB(0)));
            return (
              <rect key={d.ts} x={x(i) - barW / 2} y={top} width={barW} height={hgt} rx={Math.min(2, barW / 2)}
                fill={d.bias >= 0 ? "var(--long)" : "var(--short)"} opacity={hover === null || hover === i ? 1 : 0.45} />
            );
          })}
          <line x1={PAD.l} x2={W - PAD.r} y1={yB(0)} y2={yB(0)} stroke="var(--text-2)" strokeWidth="1" />

          {/* time axis */}
          {ticks.map((i) => (
            <text key={i} x={x(i)} y={AXIS_Y} fontSize="10" fill="var(--text-2)"
              textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{fmtT(data[i].ts)}</text>
          ))}

          {h && hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={PRICE.t} y2={BARS.t + BARS.h} stroke="var(--text-2)" strokeDasharray="3 3" />
              {h.px !== null && <circle cx={x(hover)} cy={yP(h.px)} r="4" fill="var(--text)" stroke="var(--surface)" strokeWidth="2" />}
            </g>
          )}
        </svg>
        {h && hover !== null && (
          <div className="pointer-events-none absolute top-10 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: `${Math.min(72, Math.max(8, (x(hover) / W) * 100))}%` }}>
            <div className="text-muted">{fmtT(h.ts)}</div>
            <div className={`num font-semibold ${h.bias >= 0 ? "text-long" : "text-short"}`}>
              Consensus {h.bias > 0 ? "+" : ""}{Math.round(h.bias * 100)} · {strength(h.bias) === "split" ? "split" : `${strength(h.bias)} ${h.bias >= 0 ? "long" : "short"}`}
            </div>
            <div className="num">{h.long} long · {h.short} short</div>
            <div className="num text-muted">Price {price(h.px)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

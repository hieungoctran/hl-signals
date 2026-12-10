"use client";
import { useRef, useState } from "react";
import type { SnapshotRow } from "@/lib/queries";
import { price, usd } from "@/lib/format";

// Same reading as Binance's "Top Trader Long/Short Ratio" and Coinglass's long/short chart:
// every bar is 100% of the top traders in this coin, green = share long (bottom), red = share short (top),
// with the price drawn over the bars so you can see what price did while they held.
const W = 1200;
const PAD = { l: 48, r: 72, t: 10, b: 26 };
const PLOT_H = 250;
const H = PAD.t + PLOT_H + PAD.b;
const MAX_BARS = 96;
const GAP = 2; // surface gap between the two segments of a bar

type Bucket = { ts: number; long: number; short: number; longNtl: number; shortNtl: number; px: number | null };

/** Keep the last snapshot of each time bucket, at most MAX_BARS buckets. */
function bucketize(rows: SnapshotRow[]): Bucket[] {
  const t0 = rows[0].ts, t1 = rows[rows.length - 1].ts;
  const size = Math.max(60_000, Math.ceil((t1 - t0 + 60_000) / MAX_BARS / 60_000) * 60_000);
  const byIdx = new Map<number, SnapshotRow>();
  for (const r of rows) byIdx.set(Math.floor((r.ts - t0) / size), r);
  return [...byIdx.entries()].sort((a, b) => a[0] - b[0]).map(([i, r]) => ({
    ts: t0 + i * size, long: r.long_count, short: r.short_count,
    longNtl: r.long_ntl, shortNtl: r.short_ntl, px: r.mark_px,
  }));
}

const shortShare = (b: Bucket) => (b.long + b.short ? b.short / (b.long + b.short) : 0.5);

/** One plain sentence about what the crowd did while price moved. */
function story(first: Bucket, last: Bucket, ticker: string): string | null {
  if (first.px === null || last.px === null) return null;
  const move = last.px / first.px - 1;
  const s0 = shortShare(first), s1 = shortShare(last);
  const majorityShort = s1 >= 0.5;
  const side = majorityShort ? "short" : "long";
  const share0 = majorityShort ? s0 : 1 - s0, share1 = majorityShort ? s1 : 1 - s1;
  const dShare = Math.round((share1 - share0) * 100);
  const movePct = `${move >= 0 ? "+" : ""}${(move * 100).toFixed(1)}%`;
  if (Math.abs(share1 - 0.5) < 0.1) return `${ticker} ${movePct} over this period, and top traders are split — no clear side.`;
  const against = majorityShort ? move > 0.01 : move < -0.01;
  const withThem = majorityShort ? move < -0.01 : move > 0.01;
  const trend = dShare >= 3 ? `more of them went ${side} (${Math.round(share0 * 100)}% → ${Math.round(share1 * 100)}%)`
    : dShare <= -3 ? `some of them gave up (${Math.round(share0 * 100)}% → ${Math.round(share1 * 100)}% ${side})`
    : `they held their ${side}s (${Math.round(share1 * 100)}% still ${side})`;
  if (against) return `${ticker} moved ${movePct} against them — and ${trend}.`;
  if (withThem) return `${ticker} moved ${movePct} their way — ${trend}.`;
  return `${ticker} barely moved (${movePct}) — ${trend}.`;
}

/** `action` sits at the top right, level with the headline (e.g. a 24h / 7 days switch). */
export function BiasChart({ history, ticker = "Price", action }: { history: SnapshotRow[]; ticker?: string; action?: React.ReactNode }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  if (history.length < 2) {
    return <p className="p-5 text-sm text-muted">History builds up as the worker runs — check back in a few minutes.</p>;
  }
  const data = bucketize(history);
  const t0 = data[0].ts, t1 = data[data.length - 1].ts;
  const plotW = W - PAD.l - PAD.r;
  const step = plotW / data.length;
  const x = (i: number) => PAD.l + i * step + step / 2;
  const barW = Math.max(1.5, step - 2);
  const y = (share: number) => PAD.t + (1 - share) * PLOT_H; // share of traders, 0..1, measured from the bottom

  // Price over the bars, on its own scale (labelled on the right, values in the tooltip).
  const pxs = data.map((d) => d.px).filter((p): p is number => p !== null);
  const lo = Math.min(...pxs), hi = Math.max(...pxs);
  const pad = (hi - lo) * 0.12 || hi * 0.002 || 1;
  const yP = (p: number) => PAD.t + (1 - (p - (lo - pad)) / (hi - lo + 2 * pad)) * PLOT_H;
  const priceLine = data.map((d, i) => (d.px === null ? "" : `${i && data[i - 1].px !== null ? "L" : "M"}${x(i).toFixed(1)},${yP(d.px).toFixed(1)}`)).join("");

  const multiDay = t1 - t0 > 26 * 3_600_000;
  const fmtT = (ts: number) => multiDay
    ? new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.min(data.length - 1, Math.round(f * (data.length - 1))))
    .filter((v, i, a) => a.indexOf(v) === i);

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(data.length - 1, Math.floor((px - PAD.l) / step))));
  };

  const now = data[data.length - 1];
  const sNow = shortShare(now);
  const majorityShort = sNow >= 0.5;
  const share = Math.round((majorityShort ? sNow : 1 - sNow) * 100);
  const split = Math.abs(sNow - 0.5) < 0.1;
  const line = story(data[0], now, ticker);
  const h = hover === null ? null : data[hover];

  return (
    <div>
      {/* Headline in plain words, then the one-line story */}
      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-bold tracking-tight">
          {split ? <>Top traders are <span className="text-muted">split</span> on {ticker}</> : (
            <><span className={`num ${majorityShort ? "text-short" : "text-long"}`}>{share}%</span> of top traders are{" "}
              <span className={majorityShort ? "text-short" : "text-long"}>{majorityShort ? "short" : "long"}</span> {ticker}</>
          )}
        </h2>
        {action}
        </div>
        <p className="num mt-0.5 text-xs text-muted">
          {now.short} short · {now.long} long · {usd(now.shortNtl)} short vs {usd(now.longNtl)} long
        </p>
        {line && <p className="mt-2 text-sm">{line}</p>}
      </div>

      <div className="relative px-2 pb-2 pt-3">
        <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 text-xs text-muted">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-short" />% short</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-sm bg-long" />% long</span>
          <span className="flex items-center gap-1.5"><i className="h-0.5 w-3 rounded bg-fg" />{ticker} price</span>
          <span className="ml-auto">
            {multiDay ? `Last ${Math.round((t1 - t0) / 86_400_000)} days` : t1 - t0 < 23 * 3_600_000 ? `Since ${fmtT(t0)} — building toward 24h` : "Last 24 hours"}
          </span>
        </div>
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none select-none"
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img"
          aria-label={`${share}% of top traders are ${majorityShort ? "short" : "long"} ${ticker} now`}>
          {/* 100% bars: long from the bottom, short on top */}
          {data.map((d, i) => {
            const s = shortShare(d);
            const mid = y(1 - s);
            const dim = hover === null || hover === i ? 1 : 0.45;
            return (
              <g key={d.ts} opacity={dim}>
                <rect x={x(i) - barW / 2} y={PAD.t} width={barW} height={Math.max(0, mid - PAD.t - GAP / 2)} rx={Math.min(2, barW / 2)} fill="var(--short)" />
                <rect x={x(i) - barW / 2} y={mid + GAP / 2} width={barW} height={Math.max(0, y(0) - mid - GAP / 2)} rx={Math.min(2, barW / 2)} fill="var(--long)" />
              </g>
            );
          })}
          {/* 50% line and share axis on the left */}
          <line x1={PAD.l} x2={W - PAD.r} y1={y(0.5)} y2={y(0.5)} stroke="var(--surface)" strokeWidth="1.5" strokeDasharray="6 5" opacity="0.9" />
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <text key={v} x={PAD.l - 8} y={y(v) + (v === 1 ? 8 : v === 0 ? 0 : 3)} textAnchor="end" fontSize="10" fill="var(--text-2)">
              {Math.round(v * 100)}%
            </text>
          ))}

          {/* price line with a halo so it reads on both colours */}
          <path d={priceLine} fill="none" stroke="var(--surface)" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" opacity="0.85" />
          <path d={priceLine} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <text x={W - PAD.r + 8} y={yP(hi) + 3} fontSize="10" fill="var(--text-2)">{price(hi)}</text>
          <text x={W - PAD.r + 8} y={yP(lo) + 3} fontSize="10" fill="var(--text-2)">{price(lo)}</text>

          {/* time axis */}
          {ticks.map((i) => (
            <text key={i} x={x(i)} y={H - 6} fontSize="10" fill="var(--text-2)"
              textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{fmtT(data[i].ts)}</text>
          ))}

          {h && hover !== null && (
            <g pointerEvents="none">
              <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={y(0)} stroke="var(--text)" strokeOpacity="0.5" strokeDasharray="3 3" />
              {h.px !== null && <circle cx={x(hover)} cy={yP(h.px)} r="4.5" fill="var(--text)" stroke="var(--surface)" strokeWidth="2" />}
            </g>
          )}
        </svg>
        {h && hover !== null && (
          <div className="pointer-events-none absolute top-12 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: `${Math.min(70, Math.max(6, (x(hover) / W) * 100))}%` }}>
            <div className="text-muted">{fmtT(h.ts)}</div>
            <div className="num mt-0.5 font-semibold text-short">{Math.round(shortShare(h) * 100)}% short <span className="font-normal text-muted">({h.short} traders)</span></div>
            <div className="num font-semibold text-long">{Math.round((1 - shortShare(h)) * 100)}% long <span className="font-normal text-muted">({h.long} traders)</span></div>
            <div className="num mt-0.5">{ticker} {price(h.px)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

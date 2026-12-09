"use client";
import { useRef, useState } from "react";
import type { SnapshotRow } from "@/lib/queries";
import { price } from "@/lib/format";

const W = 720, H = 200, PAD = { l: 40, r: 12, t: 12, b: 24 };

/** Weighted consensus over the last 24h: one series, zero baseline, crosshair tooltip. */
export function BiasChart({ history }: { history: SnapshotRow[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  if (history.length < 2) {
    return <p className="text-sm text-muted p-4">History builds up as the worker runs — check back in a few minutes.</p>;
  }
  const t0 = history[0].ts, t1 = history[history.length - 1].ts;
  const x = (ts: number) => PAD.l + ((ts - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r);
  const y = (b: number) => PAD.t + ((1 - b) / 2) * (H - PAD.t - PAD.b);
  const line = history.map((h, i) => `${i ? "L" : "M"}${x(h.ts).toFixed(1)},${y(h.bias).toFixed(1)}`).join("");
  const area = `${line}L${x(t1)},${y(0)}L${x(t0)},${y(0)}Z`;
  const fmtT = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    history.forEach((h, i) => { if (Math.abs(x(h.ts) - px) < Math.abs(x(history[best].ts) - px)) best = i; });
    setHover(best);
  };
  const h = hover === null ? null : history[hover];

  return (
    <div className="relative">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto touch-none"
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <defs>
          <clipPath id="above"><rect x="0" y="0" width={W} height={y(0)} /></clipPath>
          <clipPath id="below"><rect x="0" y={y(0)} width={W} height={H} /></clipPath>
        </defs>
        {[1, 0.5, 0, -0.5, -1].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={v === 0 ? 1.5 : 1} />
            <text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="var(--text-2)">{v * 100}</text>
          </g>
        ))}
        <text x={PAD.l} y={H - 6} fontSize="10" fill="var(--text-2)">{fmtT(t0)}</text>
        <text x={W - PAD.r} y={H - 6} fontSize="10" fill="var(--text-2)" textAnchor="end">{fmtT(t1)}</text>
        <path d={area} fill="var(--long)" opacity="0.18" clipPath="url(#above)" />
        <path d={area} fill="var(--short)" opacity="0.18" clipPath="url(#below)" />
        <path d={line} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" />
        {h && (
          <g>
            <line x1={x(h.ts)} x2={x(h.ts)} y1={PAD.t} y2={H - PAD.b} stroke="var(--text-2)" strokeDasharray="3 3" />
            <circle cx={x(h.ts)} cy={y(h.bias)} r="4" fill="var(--text)" stroke="var(--surface)" strokeWidth="2" />
          </g>
        )}
      </svg>
      {h && (
        <div className="pointer-events-none absolute top-2 rounded border border-line bg-surface-2 px-2.5 py-1.5 text-xs shadow"
          style={{ left: `${Math.min(70, (x(h.ts) / W) * 100)}%` }}>
          <div className="text-muted">{fmtT(h.ts)}</div>
          <div className="num">Consensus {(h.bias * 100).toFixed(0)}</div>
          <div className="num">{h.long_count} long · {h.short_count} short</div>
          <div className="num text-muted">Price {price(h.mark_px)}</div>
        </div>
      )}
    </div>
  );
}

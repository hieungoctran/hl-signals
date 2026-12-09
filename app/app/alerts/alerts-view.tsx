"use client";
import { CoinName } from "@/components/coin";
import { useLive, LiveDot } from "@/components/live";
import { SidePill } from "@/components/signal-card";
import { Notice, Panel, Td, Th } from "@/components/ui";
import { NotifyButton } from "@/components/setup-alerts";
import type { SetupRow, SetupStats, Status } from "@/lib/queries";
import { ago, pct, price } from "@/lib/format";

type Data = { status: Status; open: SetupRow[]; watching: SetupRow[]; closed: SetupRow[]; stats: SetupStats[] };

/** The same trade is often found by several settings at once: show it once, with every setting that found it. */
function group(rows: SetupRow[], key: (r: SetupRow) => string) {
  const out = new Map<string, { row: SetupRow; settings: string[] }>();
  for (const r of rows) {
    const k = key(r);
    const g = out.get(k);
    if (g) g.settings.push(r.params_id);
    else out.set(k, { row: r, settings: [r.params_id] });
  }
  return [...out.values()];
}
const minute = (t: number | null) => Math.floor((t ?? 0) / 60_000);
const setting = (id: string) => id.replace(/^setup:/, "").replace(/:d[\d.]+/, "").replace(/:r(\d+)/, " · $1h");
const sideOf = (r: SetupRow) => (r.side > 0 ? "long" : "short") as "long" | "short";
const OUTCOME: Record<string, { label: string; cls: string }> = {
  hit_target: { label: "Target hit", cls: "bg-long/10 text-long" },
  hit_stop: { label: "Stopped out", cls: "bg-short/10 text-short" },
  expired: { label: "Expired", cls: "bg-surface-2 text-muted" },
};

export function AlertsView() {
  const { data, error, now } = useLive<Data>("/api/setups", 15_000);
  if (error && !data) return <Notice>Can&apos;t load alerts: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;

  const open = group(data.open, (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`);
  const watching = group(data.watching, (r) => `${r.coin}|${r.side}`);
  const closed = group(data.closed, (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-extrabold tracking-tight">Alerts</h1>
            <span className="rounded-md bg-violet-bg px-1.5 py-0.5 text-[10px] font-bold text-violet-fg">ADMIN · TESTING</span>
          </div>
          <p className="mt-1 text-muted">
            <b className="text-fg">Defended dip:</b> most top traders on one side are losing, but they hold or add instead of
            cutting, and price has stopped moving against them. Entry near their adds, stop past the recent extreme, target at
            their average entry. Only you can see this page while it&apos;s being proven on real data.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <NotifyButton />
          <span className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs text-muted">
            <LiveDot at={data.status.lastCycleAt} now={now} />
          </span>
        </div>
      </div>

      {/* Entries */}
      <section>
        <h2 className="mb-3 text-lg font-bold">Entry now <span className="text-muted font-normal">· {open.length}</span></h2>
        {open.length === 0 ? (
          <Notice>No open entries right now. They show up here — and as a browser notification — the moment one triggers.</Notice>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {open.map(({ row: r, settings }) => <EntryCard key={r.id} r={r} settings={settings} now={now} />)}
          </div>
        )}
      </section>

      {/* Watching */}
      <Panel title={<>Watching <span className="font-normal text-muted">· {watching.length} — crowd is losing, waiting for their reaction</span></>}>
        {watching.length === 0 ? <p className="px-5 py-4 text-sm text-muted">Nothing on watch.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><Th left>Coin</Th><Th>Crowd</Th><Th>Underwater</Th><Th>Added / cut</Th><Th>Their avg entry</Th><Th>Price</Th><Th>Since</Th></tr></thead>
              <tbody>
                {watching.map(({ row: r }) => (
                  <tr key={r.id} className="border-t border-line">
                    <Td><span className="flex items-center gap-2"><CoinName coin={r.coin} /> <SidePill side={sideOf(r)} size="sm" /></span></Td>
                    <Td>{r.crowd ?? "—"}</Td>
                    <Td>{pct(r.underwater, 0, false)}</Td>
                    <Td>{r.adders ?? 0} / {r.cutters ?? 0}</Td>
                    <Td>{price(r.crowd_entry)}</Td>
                    <Td>{price(r.mark_px)}</Td>
                    <Td muted>{ago(r.watch_at, now)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Closed */}
      <Panel title={<>Closed <span className="font-normal text-muted">· {closed.length}</span></>}>
        {closed.length === 0 ? <p className="px-5 py-4 text-sm text-muted">No closed trades yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><Th left>Coin</Th><Th>Entry</Th><Th>Exit</Th><Th>Result</Th><Th>P/L</Th><Th>24h after entry</Th><Th>Closed</Th></tr></thead>
              <tbody>
                {closed.map(({ row: r }) => {
                  const o = OUTCOME[r.outcome ?? ""] ?? { label: r.outcome ?? "—", cls: "bg-surface-2 text-muted" };
                  return (
                    <tr key={r.id} className="border-t border-line">
                      <Td><span className="flex items-center gap-2"><CoinName coin={r.coin} /> <SidePill side={sideOf(r)} size="sm" /></span></Td>
                      <Td>{price(r.entry)}</Td>
                      <Td>{price(r.exit_px)}</Td>
                      <Td><span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${o.cls}`}>{o.label}</span></Td>
                      <Td><span className={(r.ret ?? 0) >= 0 ? "text-long" : "text-short"}>{pct(r.ret)}</span></Td>
                      <Td>{pct(r.ret_24h)}</Td>
                      <Td muted>{ago(r.closed_at, now)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Track record per setting */}
      <Panel title="Track record by setting">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr><Th left>Setting</Th><Th>Watched</Th><Th>Entries</Th><Th>Closed</Th><Th>Target hit</Th><Th>Stopped</Th><Th>Win</Th><Th>Avg / trade</Th><Th>24h win</Th><Th>24h avg</Th></tr></thead>
            <tbody>
              {data.stats.map((s) => (
                <tr key={s.params_id} className="border-t border-line">
                  <Td><span className="font-mono text-xs">{setting(s.params_id)}</span></Td>
                  <Td>{s.watched}</Td>
                  <Td>{s.entries}</Td>
                  <Td>{s.closed}</Td>
                  <Td>{s.closed ? pct(s.target / s.closed, 0, false) : "—"}</Td>
                  <Td>{s.closed ? pct(s.stop / s.closed, 0, false) : "—"}</Td>
                  <Td>{s.closed ? pct(s.wins / s.closed, 0, false) : "—"}</Td>
                  <Td>{pct(s.avg_ret)}</Td>
                  <Td>{s.n24 ? pct(s.w24 / s.n24, 0, false) : "—"}</Td>
                  <Td>{pct(s.avg24)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">
          Setting = market · minimum top traders · share underwater · reaction window. Exits are checked on the live price every minute.
        </p>
      </Panel>
    </div>
  );
}

function EntryCard({ r, settings, now }: { r: SetupRow; settings: string[]; now: number }) {
  const side = sideOf(r);
  const px = r.mark_px ?? r.entry!;
  const pnl = r.side * (px / r.entry! - 1);
  // Where price sits between the stop (0%) and the target (100%).
  const prog = Math.max(0, Math.min(1, (r.side * (px - r.stop!)) / (r.side * (r.target! - r.stop!))));
  const entryProg = Math.max(0, Math.min(1, (r.side * (r.entry! - r.stop!)) / (r.side * (r.target! - r.stop!))));
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-xl font-bold"><CoinName coin={r.coin} size="lg" /></span>
          <SidePill side={side} />
        </div>
        <div className="text-right">
          <div className={`num text-lg font-bold ${pnl >= 0 ? "text-long" : "text-short"}`}>{pct(pnl)}</div>
          <div className="text-xs text-muted">since entry · {ago(r.entry_at, now)}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-2 text-center">
        {[
          ["Entry zone", r.entry_lo === r.entry_hi ? price(r.entry) : `${price(r.entry_lo)}–${price(r.entry_hi)}`],
          ["Stop", price(r.stop)],
          ["Target", price(r.target)],
          ["R:R", r.rr ? r.rr.toFixed(1) : "—"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl bg-surface-2 px-2 py-2">
            <div className="text-[10px] text-muted">{k}</div>
            <div className="num text-sm font-semibold">{v}</div>
          </div>
        ))}
      </div>

      {/* stop ←— price —→ target */}
      <div className="mt-4">
        <div className="relative h-2 rounded-full bg-gradient-to-r from-short/40 via-neutral to-long/40">
          <span className="absolute top-1/2 h-3.5 w-0.5 -translate-y-1/2 bg-muted" style={{ left: `${entryProg * 100}%` }} title="Entry" />
          <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-fg" style={{ left: `${prog * 100}%` }} title="Price now" />
        </div>
        <div className="num mt-1 flex justify-between text-[10px] text-muted">
          <span>stop</span><span>now {price(px)}</span><span>target</span>
        </div>
      </div>

      <p className="mt-3 text-sm">
        {r.crowd} top traders {side}, {pct(r.underwater, 0, false)} of them losing — {r.adders} added, {r.cutters} cut.
        Their average entry is {price(r.crowd_entry)}.
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {settings.map((s) => <span key={s} className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">{setting(s)}</span>)}
      </div>
    </div>
  );
}

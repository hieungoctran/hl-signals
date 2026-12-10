"use client";
import { useLive } from "@/components/live";
import { Notice, Td, Th } from "@/components/ui";
import { NotifyButton } from "@/components/setup-alerts";
import type { SetupRow, SetupStats, Status } from "@/lib/queries";
import { ago, pct, price } from "@/lib/format";
import { SignalHistory } from "./history";
import { group, minute, setting } from "./shared";
import { AddTicker, TickerLink, WatchRow, useAllCoins, useWatchlist } from "./watchlist";

type Data = { status: Status; open: SetupRow[]; watching: SetupRow[]; history: SetupRow[]; stats: SetupStats[] };

const DAY = 86_400_000;
const CLOSED: Record<string, { label: string; cls: string }> = {
  hit_target: { label: "TARGET HIT", cls: "text-long" },
  hit_stop: { label: "STOPPED OUT", cls: "text-short" },
  expired: { label: "EXPIRED", cls: "text-muted" },
};

/** One table, one row per symbol, grouped like a signal board: entries, then watching, then recently closed. */
export function AlertsView() {
  const { data, error, now } = useLive<Data>("/api/setups", 15_000);
  const coins = useAllCoins();
  const watch = useWatchlist();
  if (error && !data) return <Notice>Can&apos;t load alerts: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;

  const open = group(data.open, (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`).map((g) => g.row);
  const openCoins = new Set(open.map((r) => r.coin));
  const watching = group(data.watching, (r) => `${r.coin}|${r.side}`).map((g) => g.row).filter((r) => !openCoins.has(r.coin));
  const closed = group(data.history.filter((r) => r.state === "closed" && (r.closed_at ?? 0) > now - DAY),
    (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`).map((g) => g.row);
  const longs = open.filter((r) => r.side > 0).length;
  const setupOf = (coin: string) => {
    const o = open.find((r) => r.coin === coin);
    if (o) return { kind: "open" as const, r: o };
    const w = data.watching.find((r) => r.coin === coin);
    return w ? { kind: "watch" as const, r: w } : undefined;
  };

  return (
    <div className="space-y-6">
      {/* Title + board summary */}
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex items-center gap-2">
          <h1 className="text-3xl font-extrabold tracking-tight">Alerts</h1>
          <span className="rounded-md bg-violet-bg px-1.5 py-0.5 text-[10px] font-bold text-violet-fg">BETA</span>
        </div>
        <p className="max-w-xl text-sm text-muted">
          Top traders are losing on a coin but holding or adding — and price has stopped going against them. Entry, stop and target come with every signal.
        </p>
        <div className="num flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-long" />{longs} LONG</span>
          <span className="text-muted">|</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-short" />{open.length - longs} SHORT</span>
          <span className="text-muted">|</span>
          <span>{closed.length} CLOSED 24H</span>
          <span className="text-muted">|</span>
          <span>{watching.length} WATCH</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted">
          <span className="num flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5">
            <i className="size-2 rounded-full bg-brand" />
            {now ? new Date(now).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}
            <span className="text-muted">· updates every 15s</span>
          </span>
          <NotifyButton />
        </div>
        <AddTicker coins={coins} watched={watch.list} onAdd={watch.add} />
      </div>

      {/* The board */}
      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                <Th left>Symbol</Th><Th>Price</Th><Th>24h %</Th><Th left>Status</Th><Th>Setup</Th>
                <Th>Entry / Stop / Target</Th><Th>Profit %</Th>
              </tr>
            </thead>
            <tbody>
              {watch.list.length > 0 && <>
                <GroupHead label="Your watchlist" n={watch.list.length} />
                {watch.list.map((coin) => (
                  <WatchRow key={coin} coin={coin} c={coins.get(coin)} setup={setupOf(coin)} onRemove={() => watch.remove(coin)} />
                ))}
              </>}
              <GroupHead label="Entry signals" n={open.length} />
              {open.length === 0 && <EmptyRow text="No entry right now — you'll get a notification when one triggers." />}
              {open.map((r) => <BoardRow key={r.id} r={r} now={now} kind="open" />)}

              <GroupHead label="Watching" n={watching.length} />
              {watching.length === 0 && <EmptyRow text="Nothing on watch." />}
              {watching.map((r) => <BoardRow key={r.id} r={r} now={now} kind="watch" />)}

              <GroupHead label="Closed · last 24h" n={closed.length} />
              {closed.length === 0 && <EmptyRow text="Nothing closed in the last 24 hours." />}
              {closed.map((r) => <BoardRow key={r.id} r={r} now={now} kind="closed" />)}
            </tbody>
          </table>
        </div>
      </section>

      {/* Everything else, out of the way */}
      <details className="group">
        <summary className="flex cursor-pointer items-center justify-center gap-2 text-sm font-semibold text-muted hover:text-fg">
          <span className="transition group-open:rotate-90">▸</span> Full history &amp; track record
        </summary>
        <div className="mt-4 space-y-6">
          <SignalHistory rows={data.history} now={now} />
          <SettingsTable stats={data.stats} />
        </div>
      </details>
    </div>
  );
}

function GroupHead({ label, n }: { label: string; n: number }) {
  return (
    <tr className="border-t border-line bg-surface-2">
      <td colSpan={7} className="px-4 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-muted">
        {label} · {n}
      </td>
    </tr>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <tr className="border-t border-line"><td colSpan={7} className="px-4 py-3 text-center text-xs text-muted">{text}</td></tr>;
}

function BoardRow({ r, now, kind }: { r: SetupRow; now: number; kind: "open" | "watch" | "closed" }) {
  const long = r.side > 0;
  const px = r.mark_px;
  const day = px && r.prev_day_px ? px / r.prev_day_px - 1 : null;
  const profit = kind === "open" && px && r.entry ? r.side * (px / r.entry - 1) : kind === "closed" ? r.ret : null;
  const sideText = long ? "LONG" : "SHORT";
  const sideCls = long ? "text-long" : "text-short";

  let status: React.ReactNode;
  let note: string;
  if (kind === "open") {
    status = <span className={`font-extrabold ${sideCls}`}>{long ? "▲" : "▼"} {sideText}</span>;
    note = `Entered ${ago(r.entry_at, now)} · ${r.crowd} traders ${long ? "long" : "short"}, ${pct(r.underwater, 0, false)} losing, ${r.adders} added / ${r.cutters} cut`;
  } else if (kind === "watch") {
    status = <span className="font-semibold italic text-muted">WAIT</span>;
    note = `${r.crowd} traders ${long ? "long" : "short"}, ${pct(r.underwater, 0, false)} losing — waiting for them to hold or add`;
  } else {
    const c = CLOSED[r.outcome ?? ""] ?? { label: (r.outcome ?? "CLOSED").toUpperCase(), cls: "text-muted" };
    status = <span className={`font-bold ${c.cls}`}>{c.label}</span>;
    note = `${sideText} · closed ${ago(r.closed_at, now)}`;
  }

  return (
    <tr className="border-t border-line hover:bg-surface-2/60">
      <Td>
        <TickerLink coin={r.coin} />
      </Td>
      <Td>{price(px)}</Td>
      <Td><span className={day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}>{pct(day, 2)}</span></Td>
      <Td>
        <div className="text-left">
          <div className="text-[13px]">{status}</div>
          <div className="max-w-[340px] truncate text-[11px] text-muted" title={note}>{note}</div>
        </div>
      </Td>
      <Td>{kind === "watch" || !r.rr ? <span className="text-muted">—</span> : <span className="whitespace-nowrap">R:R {r.rr.toFixed(1)}</span>}</Td>
      <Td>
        {kind === "watch" ? <span className="text-muted">—</span> : (
          <span className="num whitespace-nowrap text-xs">
            <span className="text-muted">E</span> {price(r.entry)} <span className="text-muted">·</span>{" "}
            <span className="text-short">SL {price(r.stop)}</span> <span className="text-muted">·</span>{" "}
            <span className="text-long">TP {price(r.target)}</span>
          </span>
        )}
      </Td>
      <Td>
        {profit === null || profit === undefined ? <span className="text-muted">—</span>
          : <span className={`font-semibold ${profit >= 0 ? "text-long" : "text-short"}`}>{pct(profit)}</span>}
      </Td>
    </tr>
  );
}

function SettingsTable({ stats }: { stats: SetupStats[] }) {
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-line px-5 py-3.5 text-sm font-semibold">Track record by setting</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr><Th left>Setting</Th><Th>Watched</Th><Th>Entries</Th><Th>Closed</Th><Th>Target hit</Th><Th>Stopped</Th><Th>Win</Th><Th>Avg / trade</Th><Th>24h win</Th><Th>24h avg</Th></tr></thead>
          <tbody>
            {stats.map((s) => (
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
    </section>
  );
}

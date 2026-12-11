"use client";
import { Children, useState } from "react";
import { useLive } from "@/components/live";
import { Notice, Panel, Td, Th } from "@/components/ui";
import { NotifyButton } from "@/components/setup-alerts";
import type { SetupRow, SetupStats, StarRow, Status } from "@/lib/queries";
import { pct, price } from "@/lib/format";
import { SignalHistory } from "./history";
import { riskAdvice, type RiskAdvice, type RiskTone } from "@/lib/risk";
import { RowTradeButton } from "@/components/trade-button";
import { group, minute } from "./shared";
import { AddTicker, EntryPx, TickerLink, WatchRow, useAllCoins, useWatchlist } from "./watchlist";
import { UpgradeButton, type Gate } from "@/components/premium";

type Data = { status: Status; open: SetupRow[]; watching: SetupRow[]; history: SetupRow[]; stats: SetupStats[]; stars?: StarRow[]; gate?: Gate };

/** Free limits written on this page; the server trims the entries (FREE_LIMITS in lib/entitlements). */
const FREE_WATCH = 3;

const DAY = 86_400_000;
const CLOSED: Record<string, { label: string; cls: string }> = {
  hit_target: { label: "TARGET HIT", cls: "text-long" },
  locked_profit: { label: "PROFIT LOCKED", cls: "text-long" },
  basket_tp: { label: "BASKET TP", cls: "text-long" },
  hit_stop: { label: "STOPPED OUT", cls: "text-short" },
  expired: { label: "EXPIRED", cls: "text-muted" },
  closed_early: { label: "CLOSED", cls: "text-muted" },
};

/** How often the board reloads; the worker manages Alerts trades every 10s. */
const REFRESH_MS = 10_000;

/** One table, one row per symbol, grouped like a signal board: entries, then watching, then recently closed. */
export function AlertsView() {
  const { data, error, now, loadedAt } = useLive<Data>("/api/setups", REFRESH_MS);
  const coins = useAllCoins();
  const watch = useWatchlist();
  if (error && !data) return <Notice>Can&apos;t load alerts: {error}</Notice>;
  if (!data) return <Notice>Loading…</Notice>;

  const open = group(data.open, (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`).map((g) => g.row);
  const openCoins = new Set(open.map((r) => r.coin));
  const watching = group(data.watching, (r) => `${r.coin}|${r.side}`).map((g) => g.row).filter((r) => !openCoins.has(r.coin));
  // Coins a 90+ trader just opened, unless the board already shows them.
  const shownCoins = new Set([...openCoins, ...watching.map((r) => r.coin)]);
  const stars = (data.stars ?? []).filter((r) => !shownCoins.has(r.coin))
    .filter((r, i, a) => a.findIndex((x) => x.coin === r.coin) === i);
  const closed = group(data.history.filter((r) => r.state === "closed" && (r.closed_at ?? 0) > now - DAY),
    (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`).map((g) => g.row);
  const longs = open.filter((r) => r.side > 0).length;
  const full = data.gate?.full ?? true;
  const lockedOpen = data.gate?.locked.open ?? 0;
  const lockedWatch = data.gate?.locked.watch ?? 0;
  const watched = full ? watch.list : watch.list.slice(0, FREE_WATCH);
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
          Top traders have just opened positions on a coin, in the same direction, and agree on it. Entry, stop and target come with every signal.
        </p>
        <div className="num flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm">
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-long" />{longs} LONG</span>
          <span className="text-muted">|</span>
          <span className="flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-short" />{open.length - longs} SHORT</span>
          <span className="text-muted">|</span>
          <span>{closed.length} CLOSED 24H</span>
          <span className="text-muted">|</span>
          <span>{watching.length + stars.length} WATCH</span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-muted">
          <span className="num relative flex items-center gap-2 overflow-hidden rounded-full border border-line bg-surface px-3 py-1.5">
            <i className="size-2 rounded-full bg-brand" />
            {now ? new Date(now).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}
            <span className="text-muted">· updates every {REFRESH_MS / 1000}s</span>
            {/* Time until the next refresh: full right after a load, draining to empty. */}
            {loadedAt > 0 && (
              <i key={loadedAt} aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-brand"
                style={{ animation: `drain ${REFRESH_MS}ms linear forwards` }} />
            )}
          </span>
          {full ? <NotifyButton /> : <span>🔔 Notifications are Premium</span>}
        </div>
        <AddTicker coins={coins} watched={watched} onAdd={watch.add} limit={full ? undefined : FREE_WATCH} />
      </div>


      {/* The board */}
      {/* The board: one card per section, like Signal history; each shows 10 rows a page. */}
      <div className="space-y-6">
        {watched.length > 0 && (
          <BoardSection label="Your watchlist" n={watched.length}>
            {watched.map((coin, i) => (
              <WatchRow key={coin} n={i + 1} coin={coin} c={coins.get(coin)} setup={setupOf(coin)} onRemove={() => watch.remove(coin)} />
            ))}
          </BoardSection>
        )}
        <BoardSection label="Entry signals" n={open.length + lockedOpen}
          after={open.length > 0 || lockedOpen > 0
            ? <>{open.length > 0 && <TotalRow rows={open} />}{lockedOpen > 0 && <LockedRow n={lockedOpen} />}</> : null}>
          {open.length === 0 && !lockedOpen && <EmptyRow text={full ? "No entry right now — you'll get a notification when one triggers." : "No entry right now."} />}
          {open.map((r, i) => <BoardRow key={r.id} n={i + 1} r={r} kind="open" full={full} />)}
        </BoardSection>
        <BoardSection label="Watching Pro Trade" n={watching.length + stars.length + lockedWatch}
          after={lockedWatch > 0 ? <LockedRow n={lockedWatch} what="on watch" /> : null}>
          {watching.length + stars.length === 0 && !lockedWatch && <EmptyRow text="Nothing on watch." />}
          {watching.map((r, i) => <BoardRow key={r.id} n={i + 1} r={r} kind="watch" full={full} />)}
          {stars.map((r, i) => <StarBoardRow key={`${r.coin}|${r.side}`} n={watching.length + i + 1} r={r} />)}
        </BoardSection>
        <BoardSection label="Closed" hint="last 24h" n={closed.length}>
          {closed.length === 0 && <EmptyRow text="Nothing closed in the last 24 hours." />}
          {closed.map((r, i) => <BoardRow key={r.id} n={i + 1} r={r} kind="closed" full={full} />)}
        </BoardSection>
      </div>

      <SignalHistory rows={data.history} now={now} />
    </div>
  );
}

/** Column widths shared by the header and every section's table, so they line up. */
function BoardCols() {
  return (
    <colgroup>
      <col className="w-10" /><col className="w-[200px] sm:w-[230px]" /><col className="w-[100px]" /><col className="w-[84px]" /><col className="w-[180px]" />
      <col className="w-[112px]" /><col className="w-[108px]" /><col className="w-[108px]" /><col className="w-[60px]" /><col className="w-[90px]" /><col />
    </colgroup>
  );
}

/** Rows per page in each section of the board. */
const SECTION_ROWS = 10;

/** A section of the board, as a card: title and count, then its rows SECTION_ROWS at a time, with pages below.
 * The table scrolls sideways on narrow screens with # and Symbol held in place; `after` (totals, the Premium row)
 * sits under the rows on every page. */
function BoardSection({ label, hint, n, children, after }: {
  label: string; hint?: string; n: number; children: React.ReactNode; after?: React.ReactNode;
}) {
  const [page, setPage] = useState(0);
  const rows = Children.toArray(children);
  const pages = Math.max(1, Math.ceil(rows.length / SECTION_ROWS));
  const pg = Math.min(page, pages - 1);
  return (
    <Panel brand title={<>{label} <span className="font-normal text-white/80">· {n}{hint ? ` · ${hint}` : ""}</span></>}>
      <div className="overflow-x-auto">
        <table className="board-sticky w-full min-w-[1150px] table-fixed text-sm sm:min-w-[1180px]">
          <BoardCols />
          <thead>
            <tr className="border-b border-line">
              <Th>#</Th><Th left>Symbol</Th><Th>Price</Th><Th>24h %</Th><Th left>Status</Th>
              <Th>Entry</Th><Th>Stop</Th><Th>Target</Th><Th>R:R</Th><Th>Profit %</Th><Th left>Risk Management</Th>
            </tr>
          </thead>
          <tbody>{rows.slice(pg * SECTION_ROWS, (pg + 1) * SECTION_ROWS)}</tbody>
          {after && <tfoot>{after}</tfoot>}
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 border-t border-line px-5 py-3 text-sm">
          <button type="button" disabled={pg === 0} onClick={() => setPage(pg - 1)}
            className="rounded-full border border-line px-3 py-1 font-semibold disabled:opacity-40 hover:enabled:bg-surface-2">← Prev</button>
          <span className="num text-muted">Page {pg + 1} of {pages}</span>
          <button type="button" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}
            className="rounded-full border border-line px-3 py-1 font-semibold disabled:opacity-40 hover:enabled:bg-surface-2">Next →</button>
        </div>
      )}
    </Panel>
  );
}

/** Free: the open entries past the free ones, as one locked row. */
function LockedRow({ n, what }: { n: number; what?: string }) {
  return (
    <tr className="border-t border-line bg-brand-soft/30">
      <td colSpan={11} className="px-4 py-3">
        <div className="board-fit flex flex-col items-center gap-2 text-center text-sm">
          <span className="font-semibold">🔒 {what ? `${n} more ${what}` : `${n} more entry signal${n === 1 ? "" : "s"}`}</span>
          <UpgradeButton className="mt-1" />
        </div>
      </td>
    </tr>
  );
}

/** Under the open entries: their profit added up, in % and in R (R = each trade's first stop distance). */
function TotalRow({ rows }: { rows: SetupRow[] }) {
  let pctSum = 0, rSum = 0;
  for (const r of rows) {
    if (!r.mark_px || !r.entry) continue;
    const ret = r.side * (r.mark_px / r.entry - 1);
    const risk = Math.abs(r.entry - (r.stop0 ?? r.stop ?? r.entry)) / r.entry;
    pctSum += ret;
    if (risk > 0) rSum += ret / risk;
  }
  const cls = (x: number) => (x >= 0 ? "text-long" : "text-short");
  return (
    <tr className="border-t-2 border-line bg-surface-2 font-semibold">
      <td className="px-2 py-2.5" />
      <td className="px-3 py-2.5 text-left text-[11px] uppercase tracking-wide text-muted">Total · {rows.length} open</td>
      <td /><td /><td /><td /><td /><td /><td />
      <Td><span className={cls(pctSum)} title="Sum of each open trade's profit %">{pct(pctSum, 1)}</span></Td>
      <td className="num px-3 py-2.5 text-left whitespace-nowrap">
        <span className={cls(rSum)} title="Sum of each open trade's profit in R">{rSum >= 0 ? "+" : ""}{rSum.toFixed(2)}R</span>
      </td>
    </tr>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <tr className="border-t border-line"><td colSpan={11} className="px-4 py-3 text-xs text-muted"><div className="board-fit text-center">{text}</div></td></tr>;
}

/** Watching because a trader scoring 90+ just opened it (not a defended-dip setup: no levels yet). */
function StarBoardRow({ n, r }: { n: number; r: StarRow }) {
  const long = r.side > 0;
  const day = r.mark_px && r.prev_day_px ? r.mark_px / r.prev_day_px - 1 : null;
  const entry = r.entry_px ?? r.px;
  const profit = entry && r.mark_px ? r.side * (r.mark_px / entry - 1) : null;
  return (
    <tr className="group border-t border-line hover:bg-surface-2/60">
      <td className="w-8 px-2 py-2.5 text-right font-mono text-[11px] text-muted tabular-nums">{n}</td>
      <Td>
        <span className="flex items-center gap-3"><TickerLink coin={r.coin} /><RowTradeButton coin={r.coin} /></span>
      </Td>
      <Td>{price(r.mark_px)}</Td>
      <Td><span className={day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}>{pct(day, 2)}</span></Td>
      <Td>
        <div className="text-left text-[13px]" title={`${r.traders} trader${r.traders === 1 ? "" : "s"} scoring 90+ opened ${long ? "a long" : "a short"} here${r.trust !== null && r.trust_n ? ` · trust ${Math.round(r.trust)} from ${r.trust_n} graded entries` : ""}`}>
          <span className="font-bold text-violet-fg">★ TOP TRADER</span>{" "}
          <span className={`text-[11px] font-semibold ${long ? "text-long" : "text-short"}`}>{long ? "LONG" : "SHORT"}</span>
          <span className="block text-[11px] text-muted">score {Math.round(r.score * 100)}{r.traders > 1 ? ` · ${r.traders} traders` : ""}</span>
        </div>
      </Td>
      <Td>{entry ? <span className="rounded-md border border-violet-fg/40 px-1.5 py-0.5 font-semibold" title="The top trader's own average entry price">{price(entry)}</span> : "—"}</Td>
      <Td muted>—</Td><Td muted>—</Td><Td muted>—</Td>
      <Td><span className={profit === null ? "text-muted" : profit >= 0 ? "text-long" : "text-short"} title="The top trader's profit since their entry">{pct(profit, 1)}</span></Td>
      <td className="px-3 py-2.5 text-left text-muted">—</td>
    </tr>
  );
}

function BoardRow({ n, r, kind, full }: { n: number; r: SetupRow; kind: "open" | "watch" | "closed"; full: boolean }) {
  const long = r.side > 0;
  const px = r.mark_px;
  const day = px && r.prev_day_px ? px / r.prev_day_px - 1 : null;
  const profit = kind === "open" && px && r.entry ? r.side * (px / r.entry - 1) : kind === "closed" ? r.ret : null;
  const sideText = long ? "LONG" : "SHORT";
  const sideCls = long ? "text-long" : "text-short";

  const watchOnly = kind === "watch" && !!r.ctx?.includes('"watchOnly":true');
  let status: React.ReactNode;
  if (kind === "open") {
    status = <span className={`font-extrabold ${sideCls}`}>{long ? "▲" : "▼"} {sideText}</span>;
  } else if (kind === "watch") {
    // A crypto signal waiting to buy cheaper than the traders: its side, and how far the price still has to go.
    const toGo = r.entry_lo && px ? r.side * (px / r.entry_lo - 1) : null;
    status = watchOnly
      ? <span title="Top traders agree, but this side is not entered for now: watch only">
          <span className="font-semibold italic text-muted">WATCH</span> <span className={`text-[11px] font-bold ${sideCls}`}>{sideText}</span>
          <span className="block text-[11px] text-muted">no entry</span>
        </span>
      : r.entry_lo || r.params_id.startsWith("fresh:")
      ? <span title="Entry once the price is better than the top traders' own entry">
          <span className="font-semibold italic text-muted">WAIT PRICE</span> <span className={`text-[11px] font-bold ${sideCls}`}>{sideText}</span>
          {toGo !== null && toGo > 0 && <span className="block text-[11px] text-muted">{pct(toGo, 1, false)} to go</span>}
        </span>
      : <span className="font-semibold italic text-muted">WAIT</span>;
  } else {
    const c = CLOSED[r.outcome ?? ""] ?? { label: (r.outcome ?? "CLOSED").toUpperCase(), cls: "text-muted" };
    status = <><span className={`font-bold ${c.cls}`}>{c.label}</span> <span className="text-[11px] text-muted">{sideText}</span></>;
  }

  return (
    <tr className="group border-t border-line hover:bg-surface-2/60">
      <td className="w-8 px-2 py-2.5 text-right font-mono text-[11px] text-muted tabular-nums">{n}</td>
      <Td>
        <span className="flex items-center gap-3"><TickerLink coin={r.coin} /><RowTradeButton coin={r.coin} /></span>
      </Td>
      <Td>{price(px)}</Td>
      <Td><span className={day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}>{pct(day, 2)}</span></Td>
      <Td>
        <div className="text-left">
          <div className="text-[13px]">{status}</div>
        </div>
      </Td>
      {kind === "watch" && !watchOnly ? <>
        <Td>{r.entry_lo ? <span title="Wait price: entry when the price gets here">{price(r.entry_lo)}</span>
          : r.params_id.startsWith("fresh:") && !watchOnly ? <span className="text-xs text-muted">🔒</span> : <span className="text-muted">—</span>}</Td>
        <Td muted>—</Td><Td muted>—</Td></> : <>
        <Td><EntryPx v={r.entry} /></Td>
        <Td><span className="text-short">{price(r.stop)}</span></Td>
        <Td><span className="text-long">{price(r.target)}</span></Td>
      </>}
      <Td muted={(kind === "watch" && !watchOnly) || !r.rr}>{(kind === "watch" && !watchOnly) || !r.rr ? "—" : r.rr.toFixed(1)}</Td>
      <Td>
        {profit === null || profit === undefined ? <span className="text-muted">—</span>
          : <span className={`font-semibold ${profit >= 0 ? "text-long" : "text-short"}`}>{pct(profit)}</span>}
      </Td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {kind !== "open" ? <span className="text-muted">—</span>
          : !full ? <a href="/pricing" title="Premium tells you when to move the stop and take profit" className="text-xs text-muted hover:text-brand">🔒 Premium</a>
          : r.entry && r.stop && r.target && px ? <RiskCell a={riskAdvice(r.side, r.entry, r.stop, r.target, px)} />
          : <span className="text-muted">—</span>}
      </td>
    </tr>
  );
}

const TONE: Record<RiskTone, string> = {
  danger: "bg-short/10 text-short",
  hold: "bg-surface-2 text-muted",
  protect: "bg-warn-bg text-warn-fg",
  profit: "bg-long/10 text-long",
};

/** Where the trade is in R, and what to do about it now; the full reason on hover. */
function RiskCell({ a }: { a: RiskAdvice | null }) {
  if (!a) return <span className="text-muted">—</span>;
  return (
    <span className="flex items-center gap-2" title={a.detail}>
      <span className={`num w-12 text-right text-xs font-semibold ${a.r >= 0 ? "text-long" : "text-short"}`}>{a.r >= 0 ? "+" : ""}{a.r.toFixed(1)}R</span>
      <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${TONE[a.tone]}`}>{a.action}</span>
    </span>
  );
}

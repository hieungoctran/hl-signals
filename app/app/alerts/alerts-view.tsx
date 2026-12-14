"use client";
import { Children, useState } from "react";
import { useLive } from "@/components/live";
import { Notice, Panel, Pills } from "@/components/ui";
import { isStock } from "@/lib/markets";
import { NotifyButton } from "@/components/setup-alerts";
import type { Paper, SetupRow, SetupStats, StarRow, Status } from "@/lib/queries";
import { pct, price } from "@/lib/format";
import { SignalHistory } from "./history";
import { ladderAdvice, riskAdvice, type RiskAdvice, type RiskTone } from "@/lib/risk";
import { RowTradeButton } from "@/components/trade-button";
import { group, minute } from "./shared";
import { AddTicker, EntryPx, TickerLink, WatchRow, useAllCoins, useWatchlist } from "./watchlist";
import { UpgradeButton, type Gate } from "@/components/premium";
import { BOARD_COLS, BoardCols, BoardHead, C, nextSort, PriceCell, TimeCell, type ProfitSort } from "./board";

type Data = { status: Status; open: SetupRow[]; watching: SetupRow[]; history: SetupRow[]; stats: SetupStats[]; stars?: StarRow[]; paper?: Paper | null; gate?: Gate };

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
  trader_exit: { label: "TRADER EXIT", cls: "text-muted" },
  manual_close: { label: "CLOSED", cls: "text-muted" },
  breakeven: { label: "BREAKEVEN", cls: "text-muted" },
};

/** Crypto rules held with no stop, like every stocks rule (worker/fresh-rules.ts noStop). */
const NO_STOP = new Set(["fresh:crypto:top5", "fresh:crypto:trustdip", "fresh:crypto:pick"]);

/** How often the board reloads; the worker manages Alerts trades every 10s. */
const REFRESH_MS = 10_000;

/** One table, one row per symbol, grouped like a signal board: entries, then watching, then recently closed. */
export function AlertsView() {
  const { data, error, now, loadedAt } = useLive<Data>("/api/setups", REFRESH_MS);
  const coins = useAllCoins();
  const watch = useWatchlist();
  const [watchSort, setWatchSort] = useState<ProfitSort>("off");
  const [entryMarket, setEntryMarket] = useState<"all" | "crypto" | "stocks">("all");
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
    (r) => `${r.coin}|${r.side}|${minute(r.entry_at)}`).map((g) => g.row)
    // Winners first (biggest profit on top), then the losers; the latest close first among equal results.
    .sort((x, y) => (y.ret ?? -1e9) - (x.ret ?? -1e9) || (y.closed_at ?? 0) - (x.closed_at ?? 0));
  const openShown = entryMarket === "all" ? open : open.filter((r) => (entryMarket === "stocks") === isStock(r.coin));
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
            {now ? new Date(now).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—"}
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


      {data.paper && <PaperAccount p={data.paper} />}

      {/* The board */}
      {/* The board: one card per section, like Signal history; each shows 10 rows a page. */}
      <div className="space-y-6">
        {watched.length > 0 && (
          <BoardSection label="Your watchlist" n={watched.length}>
            {watched.map((coin) => (
              <WatchRow key={coin} coin={coin} c={coins.get(coin)} setup={setupOf(coin)} onRemove={() => watch.remove(coin)} />
            ))}
          </BoardSection>
        )}
        {/* Free sees a sample: the best-performing rows by profit now. Said in the title so nobody reads it as the whole record. */}
        {/* All / Crypto / Stocks, like Signal history. The locked count (Free) spans both markets, so it shows under All only;
            the admin's Close basket always closes every open trade. */}
        <BoardSection key={entryMarket} label="Entry signals" n={openShown.length + (entryMarket === "all" ? lockedOpen : 0)}
          hint={lockedOpen > 0 && entryMarket === "all" ? `showing the ${open.length} best-performing` : undefined}
          right={<Pills value={entryMarket} onChange={setEntryMarket} options={[{ id: "all", label: "All" }, { id: "crypto", label: "Crypto" }, { id: "stocks", label: "Stocks" }]} />}
          after={openShown.length > 0 || (lockedOpen > 0 && entryMarket === "all")
            ? <>{openShown.length > 0 && <TotalRow rows={openShown} shown={lockedOpen > 0} />}{lockedOpen > 0 && entryMarket === "all" && <LockedRow n={lockedOpen} />}
              {data.gate?.admin && open.length > 0 && <CloseBasketRow n={open.length} />}</> : null}>
          {openShown.length === 0 && !(lockedOpen && entryMarket === "all") && <EmptyRow text={entryMarket !== "all" ? `No ${entryMarket} entry right now.` : full ? "No entry right now — you'll get a notification when one triggers." : "No entry right now."} />}
          {openShown.map((r) => <BoardRow key={r.id} r={r} kind="open" full={full} admin={!!data.gate?.admin} />)}
        </BoardSection>
        <BoardSection label="Watching Pro Trade" n={watching.length + stars.length + lockedWatch}
          sort={{ dir: watchSort, onToggle: () => setWatchSort(nextSort) }}
          hint={lockedWatch > 0 ? `showing the ${watching.length + stars.length} best-performing` : undefined}
          after={lockedWatch > 0 ? <LockedRow n={lockedWatch} what="on watch" /> : null}>
          {watching.length + stars.length === 0 && !lockedWatch && <EmptyRow text="Nothing on watch." />}
          {sortByProfit([
            ...watching.map((r) => ({ g: watchProfit(r), node: <BoardRow key={r.id} r={r} kind="watch" full={full} /> })),
            ...stars.map((r) => ({ g: starProfit(r), node: <StarBoardRow key={`${r.coin}|${r.side}`} r={r} admin={!!data.gate?.admin} /> })),
          ], watchSort)}
        </BoardSection>
        <BoardSection label="Closed" hint="last 24h" n={closed.length}>
          {closed.length === 0 && <EmptyRow text="Nothing closed in the last 24 hours." />}
          {closed.map((r) => <BoardRow key={r.id} r={r} kind="closed" full={full} />)}
        </BoardSection>
      </div>

      <SignalHistory rows={data.history} now={now} />
    </div>
  );
}

/** Column widths shared by the header and every section's table, so they line up. */
/** Rows per page in each section of the board. */
const SECTION_ROWS = 10;

/** A section of the board, as a card: title and count, then its rows SECTION_ROWS at a time, with pages below.
 * The table always fits the card (narrow screens drop columns, see ./board); `after` (totals, the Premium row)
 * sits under the rows on every page. */
/** Following every Alerts trade with a $1,000 paper account, 1% of the balance at risk a trade. */
function PaperAccount({ p }: { p: Paper }) {
  const usd = (v: number, sign = false) => `${sign && v > 0 ? "+" : v < 0 ? "−" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const tone = (v: number) => (v > 0 ? "text-long" : v < 0 ? "text-short" : "");
  const ret = p.balance / p.startBalance - 1;
  const since = new Date(p.start).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const tiles: { label: string; value: React.ReactNode; hint: string }[] = [
    { label: "Balance", value: <span className={tone(ret)}>{usd(p.balance)}</span>, hint: `${pct(ret)} from ${usd(p.startBalance)}` },
    { label: "Win rate", value: p.wins + p.losses ? `${Math.round((p.wins / (p.wins + p.losses)) * 100)}%` : "—", hint: `${p.wins} won · ${p.losses} lost${p.even ? ` · ${p.even} breakeven` : ""}` },
    { label: "Closed P&L", value: <span className={tone(p.realized - p.startBalance)}>{usd(p.realized - p.startBalance, true)}</span>,
      hint: `${p.closed} trades · avg ${p.avgR === null ? "—" : `${p.avgR >= 0 ? "+" : ""}${p.avgR.toFixed(2)}R`}` },
    { label: "Running trades", value: <span className={tone(p.unrealized)}>{usd(p.unrealized, true)}</span>, hint: `${p.open} open · next risks ${usd(p.nextRisk)}` },
  ];
  return (
    <Panel brand title={<>Paper account <span className="font-normal text-white/80">· since {since}</span></>}
      right={<span className="text-xs text-muted">$1,000 start · 1% of the balance risked a trade</span>}>
      <div className="grid grid-cols-2 divide-line lg:grid-cols-4 lg:divide-x">
        {tiles.map((t) => (
          <div key={t.label} className="px-5 py-4">
            <div className="text-xs font-medium text-muted">{t.label}</div>
            <div className="num mt-1 text-2xl font-semibold tracking-tight">{t.value}</div>
            <div className="num mt-0.5 text-xs text-muted">{t.hint}</div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function BoardSection({ label, hint, n, children, after, sort, right }: {
  label: string; hint?: string; n: number; children: React.ReactNode; after?: React.ReactNode; right?: React.ReactNode;
  sort?: { dir: ProfitSort; onToggle: () => void };
}) {
  const [page, setPage] = useState(0);
  const rows = Children.toArray(children);
  const pages = Math.max(1, Math.ceil(rows.length / SECTION_ROWS));
  const pg = Math.min(page, pages - 1);
  return (
    <Panel brand right={right} title={<>{label} <span className="font-normal text-white/80">· {n}{hint ? ` · ${hint}` : ""}</span></>}>
      {/* Wide screens: fixed columns that fit the card. Phones: columns size to their content, sideways scroll if needed. */}
      <div className="overflow-x-auto lg:overflow-visible">
        <table className="w-full table-auto text-sm lg:table-fixed">
          <BoardCols />
          <BoardHead sort={sort} />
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
      <td colSpan={BOARD_COLS} className="px-4 py-3">
        <div className="flex flex-col items-center gap-2 text-center text-sm">
          <span className="font-semibold">🔒 {what ? `${n} more ${what}` : `${n} more entry signal${n === 1 ? "" : "s"}`}</span>
          <UpgradeButton className="mt-1" />
        </div>
      </td>
    </tr>
  );
}

/** Admin only, on an open entry: close this one trade at market now (the worker does it in a few seconds). */
function CloseTradeButton({ id, coin }: { id: number; coin: string }) {
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  if (state === "sent") return <span className="text-[11px] text-muted">closing…</span>;
  const close = async () => {
    if (!confirm(`Close ${coin} at market now, profit or loss?`)) return;
    const res = await fetch("/api/admin/close", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    setState(res.ok ? "sent" : "error");
  };
  return <button type="button" onClick={close} title="Admin: close this trade at market now"
    className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted hover:border-short hover:text-short">{state === "error" ? "Retry" : "Close"}</button>;
}

/** Admin only, on a Watching Pro Trade row: enter it as an Alerts trade at market, on the top trader's side (+1% target, no stop). */
function PickTradeButton({ coin, side, px }: { coin: string; side: number; px: number | null }) {
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  if (state === "sent") return <span className="text-[11px] text-muted">picking…</span>;
  const name = coin.replace("xyz:", "");
  const pick = async () => {
    if (!confirm(`Pick ${name} ${side > 0 ? "LONG" : "SHORT"} at market${px ? ` (~${price(px)})` : ""}? It opens an Alerts trade: +1% target, no stop. It goes to Telegram and the bot.`)) return;
    const res = await fetch("/api/admin/pick", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ coin, side }) });
    setState(res.ok ? "sent" : "error");
  };
  return <button type="button" onClick={pick} title="Admin: enter this trade now as an Alerts trade"
    className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted hover:border-violet-fg hover:text-violet-fg">{state === "error" ? "Retry" : "Pick"}</button>;
}

/** Admin only, under the open entries: close all of them at market now, profit or loss (the worker does it in a few seconds). */
function CloseBasketRow({ n }: { n: number }) {
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");
  const close = async () => {
    if (!confirm(`Close all ${n} open trades at market now, profit or loss? This can't be undone.`)) return;
    const r = await fetch("/api/admin/basket", { method: "POST" });
    setState(r.ok ? "sent" : "error");
  };
  return (
    <tr className="border-t border-line">
      <td colSpan={BOARD_COLS} className="px-3 py-2.5 text-right">
        {state === "sent" ? <span className="text-xs text-muted">Closing all trades… the board updates in a few seconds.</span>
          : <button onClick={close} className="btn btn-ghost btn-sm" title="Admin: close every open trade at market now">
              {state === "error" ? "Failed, try again" : "Close basket now (admin)"}</button>}
      </td>
    </tr>
  );
}

/** Under the open entries: their profit added up, in % and in R (R = each trade's first stop distance). */
function TotalRow({ rows, shown }: { rows: SetupRow[]; shown?: boolean }) {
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
      <C col="time" />
      <C col="symbol" className="text-[11px] uppercase tracking-wide text-muted">Total · {rows.length} {shown ? "shown" : "open"}</C>
      <C col="price" /><C col="status" /><C col="entry" /><C col="stop" /><C col="target" /><C col="rr" />
      <C col="profit" className="leading-tight">
        <span className={cls(pctSum)} title="Sum of each open trade's profit %">{pct(pctSum, 1)}</span>
        <span className={`block text-[11px] xl:hidden ${cls(rSum)}`}>{rSum >= 0 ? "+" : ""}{rSum.toFixed(2)}R</span>
      </C>
      <C col="risk">
        <span className={cls(rSum)} title="Sum of each open trade's profit in R">{rSum >= 0 ? "+" : ""}{rSum.toFixed(2)}R</span>
      </C>
    </tr>
  );
}

function EmptyRow({ text }: { text: string }) {
  return <tr className="border-t border-line"><td colSpan={BOARD_COLS} className="px-4 py-3 text-xs text-muted"><div className="text-center">{text}</div></td></tr>;
}

/** Profit of a watch row since the price it went on watch at (watch-only rows carry one; a dip wait does not). */
const watchProfit = (r: SetupRow) =>
  r.ctx?.includes('"watchOnly":true') && r.entry && r.mark_px ? r.side * (r.mark_px / r.entry - 1) : null;
/** The top trader's profit since their entry. */
const starProfit = (r: StarRow) => {
  const entry = r.entry_px ?? r.px;
  return entry && r.mark_px ? r.side * (r.mark_px / entry - 1) : null;
};
/** Rows in the section's own order, or by profit (rows without one last either way). */
function sortByProfit(rows: { g: number | null; node: React.ReactNode }[], dir: ProfitSort) {
  if (dir === "off") return rows.map((x) => x.node);
  const k = dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => (a.g === null ? 1 : b.g === null ? -1 : k * (a.g - b.g))).map((x) => x.node);
}

/** Watching because a trader scoring 90+ just opened it (not a defended-dip setup: no levels yet). */
function StarBoardRow({ r, admin }: { r: StarRow; admin: boolean }) {
  const long = r.side > 0;
  // Admin: the label opens the best-scored trader's page; with several, the others are linked under it.
  const wallets = admin && r.addresses ? r.addresses.split(",") : [];
  const label = `★ ${r.traders > 1 ? `${r.traders} TOP TRADERS` : "TOP TRADER"}`;
  const entry = r.entry_px ?? r.px;
  const profit = starProfit(r);
  return (
    <tr className="group border-t border-line hover:bg-surface-2/60">
      <TimeCell t={r.at} title="When the top trader opened it" />
      <C col="symbol">
        <span className="flex min-w-0 items-center gap-2 sm:gap-3"><TickerLink coin={r.coin} /><RowTradeButton coin={r.coin} />{admin && <PickTradeButton coin={r.coin} side={r.side} px={r.mark_px} />}</span>
      </C>
      <PriceCell px={r.mark_px} prev={r.prev_day_px} />
      <C col="status">
        <div className="text-left text-[13px]" title={`${r.traders} trader${r.traders === 1 ? "" : "s"} scoring 90+ opened ${long ? "a long" : "a short"} here${r.traders > 1 ? ` · best score ${Math.round(r.score * 100)}` : ""}${r.trust !== null && r.trust_n ? ` · trust ${Math.round(r.trust)} from ${r.trust_n} graded entries` : ""}`}>
          {/* Several 90+ traders on the same side: the count goes in the label; the score shown is the best of them (the tooltip says so). */}
          {wallets.length
            ? <a href={`/app/trader/${wallets[0]}`} className="block font-bold whitespace-nowrap text-violet-fg underline decoration-dotted underline-offset-2 hover:decoration-solid" title={`Open trader ${wallets[0]}`}>{label}</a>
            : <span className="block font-bold whitespace-nowrap text-violet-fg">{label}</span>}
          <span className="block text-[11px] text-muted"><span className={`font-semibold ${long ? "text-long" : "text-short"}`}>{long ? "LONG" : "SHORT"}</span> · score {Math.round(r.score * 100)}</span>
          {wallets.length > 1 && <span className="block text-[11px] whitespace-nowrap text-muted">also {wallets.slice(1).map((a, i) => (
            <a key={a} href={`/app/trader/${a}`} className="text-violet-fg hover:underline" title={`Open trader ${a}`}>{i ? ", " : ""}{a.slice(0, 6)}…</a>))}</span>}
          {entry && <span className="block text-[11px] text-muted md:hidden">@ {price(entry)}</span>}
        </div>
      </C>
      <C col="entry">{entry ? <span className="rounded-md border border-violet-fg/40 px-1.5 py-0.5 font-semibold" title="The top trader's own average entry price">{price(entry)}</span> : "—"}</C>
      <C col="stop" muted>—</C><C col="target" muted>—</C><C col="rr" muted>—</C>
      <C col="profit"><span className={profit === null ? "text-muted" : profit >= 0 ? "text-long" : "text-short"} title="The top trader's profit since their entry">{pct(profit, 1)}</span></C>
      <C col="risk" muted>—</C>
    </tr>
  );
}

function BoardRow({ r, kind, full, admin = false }: { r: SetupRow; kind: "open" | "watch" | "closed"; full: boolean; admin?: boolean }) {
  const long = r.side > 0;
  const px = r.mark_px;
  const profit = kind === "open" && px && r.entry ? r.side * (px / r.entry - 1) : kind === "closed" ? r.ret : kind === "watch" ? watchProfit(r) : null;
  const sideText = long ? "LONG" : "SHORT";
  const sideCls = long ? "text-long" : "text-short";

  const watchOnly = kind === "watch" && !!r.ctx?.includes('"watchOnly":true');
  let status: React.ReactNode;
  if (kind === "open") {
    status = <>
      <span className={`font-extrabold ${sideCls}`}>{long ? "▲" : "▼"} {sideText}</span>
      {r.ctx?.includes('"trust":') && <span className="block text-[11px] font-bold whitespace-nowrap text-violet-fg" title="Entered because a wallet the admin trusts opened it; closes when that wallet closes">🛡 ADMIN TRUST</span>}
    </>;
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
    status = <><span className={`font-bold whitespace-nowrap ${c.cls}`}>{c.label}</span> <span className="text-[11px] text-muted">{sideText}</span></>;
  }

  // Levels this row shows: the wait price for a dip wait; entry, stop and target otherwise (watch-only rows included).
  const waitRow = kind === "watch" && !watchOnly;
  const entryCell = waitRow
    ? (r.entry_lo ? <span title="Wait price: entry when the price gets here">{price(r.entry_lo)}</span>
      : r.params_id.startsWith("fresh:") ? <span className="text-xs text-muted">🔒</span> : <span className="text-muted">—</span>)
    : <EntryPx v={r.entry} />;
  const shownEntry = waitRow ? r.entry_lo : r.entry;
  const risk = kind !== "open" ? null
    : !full ? <a href="/pricing" title="Premium tells you when to move the stop and take profit" className="text-xs text-muted hover:text-brand">🔒 Premium</a>
    // R from the first stop (stop0): a ladder trade's stop moves up, and R measured from it would grow.
    : !r.entry || !r.stop || !px ? null
    : r.params_id.startsWith("fresh:crypto") && !NO_STOP.has(r.params_id) ? <RiskCell a={ladderAdvice(r.side, r.entry, r.stop0 ?? r.stop, r.stop, px)} />
    : r.target ? <RiskCell a={riskAdvice(r.side, r.entry, r.stop0 ?? r.stop, r.target, px)} /> : null;
  const started = kind === "watch" ? r.watch_at : r.entry_at;

  return (
    <tr className="group border-t border-line hover:bg-surface-2/60">
      <TimeCell t={started} title={kind === "closed" && r.closed_at ? `Entered ${new Date(started ?? 0).toLocaleString("en-US")} · closed ${new Date(r.closed_at).toLocaleString("en-US")}` : undefined} />
      <C col="symbol">
        <span className="flex min-w-0 items-center gap-2 sm:gap-3"><TickerLink coin={r.coin} /><RowTradeButton coin={r.coin} />{admin && kind === "open" && <CloseTradeButton id={r.id} coin={r.coin.replace("xyz:", "")} />}</span>
      </C>
      <PriceCell px={px} prev={r.prev_day_px} />
      <C col="status">
        <div className="text-left text-[13px]">
          {status}
          {shownEntry ? <span className="block text-[11px] text-muted md:hidden">@ {price(shownEntry)}</span> : null}
        </div>
      </C>
      <C col="entry">{entryCell}</C>
      <C col="stop">{waitRow ? <span className="text-muted">—</span>
        : kind !== "closed" && (r.coin.includes(":") || NO_STOP.has(r.params_id))
          ? <span className="text-muted" title={`No stop: held until the target or a basket close. 1R reference: ${price(r.stop)}`}>Hold</span>
          : <span className="text-short">{price(r.stop)}</span>}</C>
      <C col="target">{waitRow ? <span className="text-muted">—</span> : <span className="text-long">{price(r.target)}</span>}</C>
      <C col="rr" muted={waitRow || !r.rr}>{waitRow || !r.rr ? "—" : r.rr.toFixed(1)}</C>
      <C col="profit" className="leading-tight">
        {profit === null || profit === undefined ? <span className="text-muted">—</span>
          : <span className={`font-semibold ${profit >= 0 ? "text-long" : "text-short"}`}>{pct(profit)}</span>}
        {risk && <span className="mt-1 flex justify-end xl:hidden">{risk}</span>}
      </C>
      <C col="risk">{risk ?? <span className="text-muted">—</span>}</C>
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

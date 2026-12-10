"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { CoinName } from "@/components/coin";
import { useLive } from "@/components/live";
import { Td } from "@/components/ui";
import type { CoinRow, SetupRow } from "@/lib/queries";
import { pct, price } from "@/lib/format";
import { isStock, ticker } from "@/lib/markets";
import { RowTradeButton } from "@/components/trade-button";

// The watchlist lives in this browser (localStorage); the Alerts page is admin-only, so one person, one list.
const KEY = "alerts_watch";
const listeners = new Set<() => void>();
const read = () => (typeof window === "undefined" ? "[]" : localStorage.getItem(KEY) ?? "[]");
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
function save(list: string[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  listeners.forEach((fn) => fn());
}

export function useWatchlist() {
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  const list: string[] = JSON.parse(raw);
  return {
    list,
    add: (coin: string) => { if (!list.includes(coin)) save([...list, coin]); },
    remove: (coin: string) => save(list.filter((c) => c !== coin)),
  };
}

/** Every coin top traders hold, crypto and stocks, keyed by its full name ("BTC", "xyz:NVDA"). */
export function useAllCoins() {
  const crypto = useLive<{ coins: CoinRow[] }>("/api/overview?market=crypto", 30_000);
  const stocks = useLive<{ coins: CoinRow[] }>("/api/overview?market=stocks", 30_000);
  const map = new Map<string, CoinRow>();
  for (const c of [...(crypto.data?.coins ?? []), ...(stocks.data?.coins ?? [])]) map.set(c.coin, c);
  return map;
}

/** Ticker name that opens the coin's detail page. */
export function TickerLink({ coin }: { coin: string }) {
  return (
    <Link href={`/app/coin/${encodeURIComponent(coin)}`} className="flex items-center gap-2 whitespace-nowrap font-bold hover:underline">
      <CoinName coin={coin} />
      <span className="hidden rounded bg-surface-2 px-1 text-[9px] font-semibold uppercase text-muted sm:inline">{isStock(coin) ? "stock" : "crypto"}</span>
    </Link>
  );
}

/** Search box with our own suggestion list (the browser's datalist looked broken and differs per browser). */
export function AddTicker({ coins, watched, onAdd, limit }: { coins: Map<string, CoinRow>; watched: string[]; onAdd: (coin: string) => void; limit?: number }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [msg, setMsg] = useState("");

  const want = q.trim().toUpperCase();
  const traders = (c: CoinRow) => c.long_count + c.short_count;
  // Tickers that start with the query first, then ones that contain it; busiest first within each.
  const matches = [...coins.values()]
    .filter((c) => !watched.includes(c.coin) && (!want || ticker(c.coin).toUpperCase().includes(want)))
    .sort((x, y) => {
      const sx = ticker(x.coin).toUpperCase().startsWith(want) ? 0 : 1, sy = ticker(y.coin).toUpperCase().startsWith(want) ? 0 : 1;
      return sx - sy || traders(y) - traders(x);
    })
    .slice(0, 8);

  // Choosing a suggestion only fills the box; + Watch (or Enter with the list closed) adds it.
  const choose = (coin: string) => {
    setQ(ticker(coin)); setOpen(false); setActive(0); setMsg("");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (open && matches.length && want !== ticker(matches[active]?.coin ?? "").toUpperCase()) return choose(matches[active].coin);
    if (!want) return;
    const exact = [...coins.keys()].find((c) => ticker(c).toUpperCase() === want || c.toUpperCase() === want);
    if (exact && watched.includes(exact)) setMsg(`${want} is already on your watchlist`);
    else if (exact && limit !== undefined && watched.length >= limit) setMsg(`Free watches up to ${limit} tickers. Remove one, or go Premium for more.`);
    else if (exact) { onAdd(exact); setQ(""); setOpen(false); setMsg(""); }
    else setMsg(`No top trader holds ${want} right now`);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, matches.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Escape") setOpen(false);
  };

  return (
    <form onSubmit={submit} className="flex w-full flex-col items-center gap-1">
      <div className="flex w-full max-w-md items-center justify-center gap-2">
        <div className="relative min-w-0 flex-1 sm:w-80 sm:flex-none">
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            value={q} autoComplete="off" spellCheck={false}
            role="combobox" aria-expanded={open && matches.length > 0} aria-controls="ticker-suggest" aria-autocomplete="list"
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); setMsg(""); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={onKey}
            placeholder="Add ticker to watch — BTC, NVDA…"
            className="input"
            style={{ paddingLeft: 38, paddingTop: 9, paddingBottom: 9, fontSize: 14 }}
          />
          {open && matches.length > 0 && (
            <ul id="ticker-suggest" role="listbox"
              className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface p-1 text-left shadow-lg">
              {matches.map((c, i) => (
                <li key={c.coin} role="option" aria-selected={i === active}
                  onMouseDown={(e) => { e.preventDefault(); choose(c.coin); }}
                  onMouseEnter={() => setActive(i)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ${i === active ? "bg-surface-2" : ""}`}>
                  <CoinName coin={c.coin} />
                  <span className="rounded bg-surface-2 px-1 text-[9px] font-semibold uppercase text-muted">{isStock(c.coin) ? "stock" : "crypto"}</span>
                  <span className="num ml-auto text-xs text-muted">{traders(c)} traders</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="submit" className="btn-ink shrink-0 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold">+ Watch</button>
      </div>
      {msg && <span className="text-xs text-short">{msg}</span>}
    </form>
  );
}

/** A watched ticker: live price and what top traders are doing; status mirrors the setup engine if it has one. */
export function WatchRow({ n, coin, c, setup, onRemove }: { n: number; coin: string; c?: CoinRow; setup?: { kind: "open" | "watch"; r: SetupRow }; onRemove: () => void }) {
  const px = c?.mark_px ?? setup?.r.mark_px ?? null;
  const prev = c?.prev_day_px ?? setup?.r.prev_day_px ?? null;
  const day = px && prev ? px / prev - 1 : null;
  const long = setup ? setup.r.side > 0 : false;

  let status: React.ReactNode = <span className="font-semibold italic text-muted">DO NOTHING</span>;
  if (setup?.kind === "open") {
    status = <span className={`font-extrabold ${long ? "text-long" : "text-short"}`}>{long ? "▲ LONG" : "▼ SHORT"}</span>;
  } else if (setup?.kind === "watch") {
    status = <span className="font-semibold italic text-muted">WAIT</span>;
  }

  return (
    <tr className="group border-t border-line hover:bg-surface-2/60">
      <td className="w-8 px-2 py-2.5 text-right font-mono text-[11px] text-muted tabular-nums">{n}</td>
      <Td>
        <span className="flex items-center gap-2">
          <TickerLink coin={coin} />
          <button onClick={onRemove} title="Stop watching" className="text-short/70 hover:text-short">✕</button>
          <RowTradeButton coin={coin} />
        </span>
      </Td>
      <Td>{price(px)}</Td>
      <Td><span className={day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}>{pct(day, 2)}</span></Td>
      <Td>
        <div className="text-left">
          <div className="text-[13px]">{status}</div>
        </div>
      </Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
      <td className="px-3 py-2.5 text-muted">—</td>
    </tr>
  );
}

/** The entry price, the number people act on: bold in a light box, apart from red stop and green target. */
export function EntryPx({ v }: { v: number | null }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return <span className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 font-bold text-fg">{price(v)}</span>;
}


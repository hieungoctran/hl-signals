"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { CoinName } from "@/components/coin";
import { useLive } from "@/components/live";
import { Td } from "@/components/ui";
import type { CoinRow, SetupRow } from "@/lib/queries";
import { pct, price } from "@/lib/format";
import { isStock, ticker } from "@/lib/markets";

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
      <span className="rounded bg-surface-2 px-1 text-[9px] font-semibold uppercase text-muted">{isStock(coin) ? "stock" : "crypto"}</span>
    </Link>
  );
}

export function AddTicker({ coins, onAdd }: { coins: Map<string, CoinRow>; onAdd: (coin: string) => void }) {
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const names = [...coins.keys()].sort((a, b) => ticker(a).localeCompare(ticker(b)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const want = q.trim().toUpperCase();
    if (!want) return;
    const hit = names.find((c) => c.toUpperCase() === want) ?? names.find((c) => ticker(c).toUpperCase() === want);
    if (!hit) { setErr(`No top trader holds ${want} right now`); return; }
    onAdd(hit);
    setQ(""); setErr("");
  };

  return (
    <form onSubmit={submit} className="flex flex-col items-center gap-1">
      <div className="flex items-center gap-2">
        <div className="relative w-72">
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            list="alert-tickers" value={q} onChange={(e) => { setQ(e.target.value); setErr(""); }}
            placeholder="Add ticker to watch (e.g. BTC, NVDA)"
            className="input w-full pl-9"
          />
          <datalist id="alert-tickers">
            {names.map((c) => <option key={c} value={ticker(c)}>{isStock(c) ? "US stock" : "Crypto"}</option>)}
          </datalist>
        </div>
        <button type="submit" className="btn-ink rounded-lg px-4 py-2 text-sm font-semibold">+ Watch</button>
      </div>
      {err && <span className="text-xs text-short">{err}</span>}
    </form>
  );
}

/** A watched ticker: live price and what top traders are doing; status mirrors the setup engine if it has one. */
export function WatchRow({ coin, c, setup, onRemove }: { coin: string; c?: CoinRow; setup?: { kind: "open" | "watch"; r: SetupRow }; onRemove: () => void }) {
  const px = c?.mark_px ?? setup?.r.mark_px ?? null;
  const prev = c?.prev_day_px ?? setup?.r.prev_day_px ?? null;
  const day = px && prev ? px / prev - 1 : null;
  const long = setup ? setup.r.side > 0 : false;

  let status: React.ReactNode = <span className="font-semibold italic text-muted">DO NOTHING</span>;
  let note = c ? `${c.long_count} top traders long / ${c.short_count} short · consensus ${c.bias >= 0 ? "+" : ""}${Math.round(c.bias * 100)}` : "No top trader holds it right now";
  if (setup?.kind === "open") {
    status = <span className={`font-extrabold ${long ? "text-long" : "text-short"}`}>{long ? "▲ LONG" : "▼ SHORT"}</span>;
    note = "Entry signal — see the top of the board";
  } else if (setup?.kind === "watch") {
    status = <span className="font-semibold italic text-muted">WAIT</span>;
    note = `${setup.r.crowd} traders ${long ? "long" : "short"}, ${pct(setup.r.underwater, 0, false)} losing — waiting for them to hold or add`;
  }

  return (
    <tr className="border-t border-line hover:bg-surface-2/60">
      <Td>
        <span className="flex items-center gap-2">
          <TickerLink coin={coin} />
          <button onClick={onRemove} title="Stop watching" className="text-short/70 hover:text-short">✕</button>
        </span>
      </Td>
      <Td>{price(px)}</Td>
      <Td><span className={day === null ? "text-muted" : day >= 0 ? "text-long" : "text-short"}>{pct(day, 2)}</span></Td>
      <Td>
        <div className="text-left">
          <div className="text-[13px]">{status}</div>
          <div className="max-w-[340px] truncate text-[11px] text-muted" title={note}>{note}</div>
        </div>
      </Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
      <Td><span className="text-muted">—</span></Td>
    </tr>
  );
}

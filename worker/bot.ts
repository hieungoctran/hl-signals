// Hyperliquid bot: mirrors the Alerts trades (fresh:* rules) on a real Hyperliquid account through an API wallet.
// Off unless HL_BOT_MODE is set. The keys are set by the owner in Railway; nothing here moves funds (an API wallet can
// place and cancel orders, not withdraw).
//
//   HL_BOT_MODE      off (default) | dry (decides and logs the orders it would send, fills simulated at the mid) | live
//   HL_BOT_KEY       private key of the API wallet (live only)
//   HL_BOT_ACCOUNT   address of the account it trades: the subaccount (sent as vaultAddress) or, with HL_BOT_USE_VAULT=0,
//                    the master account the API wallet belongs to
//   HL_BOT_RULES     optional: comma-separated Alerts rule ids to follow (default: every fresh:* rule)
//   HL_BOT_DRY_EQUITY  optional: starting equity of the dry run (default 1000)
//   HL_BOT_SIZE_PCT / HL_BOT_LEVERAGE / HL_BOT_SL_PCT / HL_BOT_DAY_LOSS_PCT / HL_BOT_MAX_OPEN / HL_BOT_MAX_MARGIN_PCT:
//                    optional overrides of BOT below (percent values as fractions, e.g. 0.1)
//
// Each trade: isolated margin at BOT.leverage, margin BOT.sizePct of equity, IOC entry with at most BOT.maxSlip slippage
// (skipped if the price already moved more than that from the Alerts entry), a reduce-only take-profit at the Alerts
// target and a reduce-only emergency stop BOT.slPct from the fill. Closed when the Alerts trade closes (basket, admin Close,
// target). New entries stop for the rest of the UTC day once equity is BOT.dayLossPct below the day's start.
import type { DatabaseSync } from "node:sqlite";
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { formatPrice, formatSize, SymbolConverter } from "@nktkas/hyperliquid/utils";
import { privateKeyToAccount } from "viem/accounts";

const num = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v > 0 ? v : d; };
export const BOT = {
  sizePct: num("HL_BOT_SIZE_PCT", 0.1),        // margin per trade, share of equity
  leverage: num("HL_BOT_LEVERAGE", 3),          // isolated
  slPct: num("HL_BOT_SL_PCT", 0.08),            // emergency stop from the fill
  dayLossPct: num("HL_BOT_DAY_LOSS_PCT", 0.05), // no new entries for the day past this loss
  maxOpen: num("HL_BOT_MAX_OPEN", 5),
  maxMarginPct: num("HL_BOT_MAX_MARGIN_PCT", 0.6),
  maxSlip: 0.005,                               // entry: worst price vs the mid, and how far from the Alerts entry is too late
  closeSlip: 0.02,                              // closing at market
  minNotional: 11,                              // Hyperliquid's minimum order is $10
  feeDry: 0.0009,                               // dry run: taker fees in and out, share of notional
  tickMs: 15_000,
};
type Mode = "off" | "dry" | "live";

export function ensureBotTables(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS bot_orders (
    setup_id INTEGER NOT NULL, mode TEXT NOT NULL,
    coin TEXT NOT NULL, side INTEGER NOT NULL, rule TEXT,
    state TEXT NOT NULL,          -- open | closed | skipped | error
    at INTEGER NOT NULL,          -- when the bot acted
    sz REAL, entry REAL, tp REAL, sl REAL, margin REAL,
    closed_at INTEGER, exit REAL, pnl REAL,
    reason TEXT,                  -- skip/error reason, or how it closed: target | stop | alerts_<outcome> | close_all | exchange
    PRIMARY KEY (setup_id, mode))`);
}

const meta = (db: DatabaseSync, k: string) => (db.prepare("SELECT value FROM meta WHERE key = ?").get(k) as { value: string } | undefined)?.value;
const setMeta = (db: DatabaseSync, k: string, v: string) =>
  db.prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
const dexOf = (coin: string) => (coin.includes(":") ? coin.split(":")[0] : "");

type Row = { setup_id: number; coin: string; side: number; sz: number; entry: number; tp: number; sl: number; margin: number; at: number };
type Exchange = {
  equity: number;
  pos: Map<string, { szi: number; entryPx: number }>;
  mids: Map<string, number>;
};

let running = false, conv: SymbolConverter | null = null, convAt = 0;
const transport = new HttpTransport();
const realInfo = new InfoClient({ transport });

async function converter() {
  if (!conv || Date.now() - convAt > 3_600_000) { conv = await SymbolConverter.create({ transport, dexs: ["xyz"] }); convAt = Date.now(); }
  return conv;
}

type Info = Pick<InfoClient, "allMids" | "clearinghouseState" | "openOrders" | "userFillsByTime">;
type Ex = Pick<ExchangeClient, "order" | "cancel" | "updateLeverage">;
/** Test hook: a fake exchange and info client in place of Hyperliquid's. */
export type BotDeps = { info?: Info; ex?: Ex; mode?: Mode };

async function readExchange(info: Info, account: `0x${string}` | null): Promise<Exchange> {
  const mids = new Map<string, number>();
  for (const dex of ["", "xyz"]) for (const [k, v] of Object.entries(await info.allMids(dex ? { dex } : {}))) mids.set(k, Number(v));
  const pos = new Map<string, { szi: number; entryPx: number }>();
  let equity = 0;
  if (account) for (const dex of ["", "xyz"]) {
    const s = await info.clearinghouseState({ user: account, ...(dex ? { dex } : {}) });
    equity += Number(s.marginSummary.accountValue);
    for (const p of s.assetPositions) if (Number(p.position.szi)) pos.set(p.position.coin, { szi: Number(p.position.szi), entryPx: Number(p.position.entryPx) });
  }
  return { equity, pos, mids };
}

/** One bot round (exported for tests). Errors are kept in meta.bot_status for the admin page. */
export async function botTick(db: DatabaseSync, log: (...a: unknown[]) => void, deps: BotDeps = {}) {
  const info = deps.info ?? realInfo;
  const mode = deps.mode ?? (["dry", "live"].includes(process.env.HL_BOT_MODE ?? "") ? process.env.HL_BOT_MODE : "off") as Mode;
  const now = Date.now();
  const status: Record<string, unknown> = { mode, at: now, cfg: BOT };
  if (mode === "off") { setMeta(db, "bot_status", JSON.stringify(status)); return; }
  const accountEnv = process.env.HL_BOT_ACCOUNT?.toLowerCase();
  const account = accountEnv && /^0x[0-9a-f]{40}$/.test(accountEnv) ? accountEnv as `0x${string}` : null;
  let ex: Ex | null = deps.ex ?? null;
  if (mode === "live" && !ex) {
    const key = process.env.HL_BOT_KEY?.trim();
    if (!account || !key || !/^(0x)?[0-9a-fA-F]{64}$/.test(key)) {
      setMeta(db, "bot_status", JSON.stringify({ ...status, error: "live needs HL_BOT_KEY and HL_BOT_ACCOUNT" })); return;
    }
    const wallet = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as `0x${string}`);
    ex = new ExchangeClient({ transport, wallet, ...(process.env.HL_BOT_USE_VAULT === "0" ? {} : { defaultVaultAddress: account }) });
    status.agent = wallet.address;
  }
  if (!meta(db, `bot_started_${mode}`)) setMeta(db, `bot_started_${mode}`, String(now)); // only Alerts trades opened from now on
  const started = Number(meta(db, `bot_started_${mode}`));
  const errors: string[] = [];
  const X = await readExchange(info, mode === "live" ? account : null);
  const cv = await converter();
  const openRows = () => db.prepare("SELECT setup_id, coin, side, sz, entry, tp, sl, margin, at FROM bot_orders WHERE mode = ? AND state = 'open'").all(mode) as Row[];

  // Equity: live from the account; dry = the starting equity plus closed dry trades.
  let equity = X.equity;
  if (mode === "dry") {
    const closedPnl = (db.prepare("SELECT COALESCE(SUM(pnl), 0) p FROM bot_orders WHERE mode = 'dry' AND state = 'closed'").get() as { p: number }).p;
    const openPnl = openRows().reduce((s, r) => s + r.side * ((X.mids.get(r.coin) ?? r.entry) - r.entry) * r.sz, 0);
    equity = num("HL_BOT_DRY_EQUITY", 1000) + closedPnl + openPnl;
  }
  const day = new Date(now).toISOString().slice(0, 10);
  if (meta(db, `bot_day_${mode}`) !== day) { setMeta(db, `bot_day_${mode}`, day); setMeta(db, `bot_day_equity_${mode}`, String(equity)); }
  const dayStart = Number(meta(db, `bot_day_equity_${mode}`)) || equity;
  const halted = equity <= dayStart * (1 - BOT.dayLossPct);
  const paused = meta(db, "bot_paused") === "1";

  const sideOrder = (coin: string, isBuy: boolean, px: number, sz: number, reduce: boolean, t: "Ioc" | "Gtc" | { sl: number }) => {
    const dec = cv.getSzDecimals(coin)!;
    const p = formatPrice(px, dec);
    return {
      a: cv.getAssetId(coin)!, b: isBuy, p, s: formatSize(sz, dec), r: reduce,
      t: typeof t === "string" ? { limit: { tif: t } } : { trigger: { isMarket: true, triggerPx: formatPrice(t.sl, dec), tpsl: "sl" as const } },
    };
  };
  const cancelAll = async (coin: string) => {
    if (!ex || !account) return;
    const oo = await info.openOrders({ user: account, ...(dexOf(coin) ? { dex: dexOf(coin) } : {}) });
    const mine = oo.filter((o) => o.coin === coin).map((o) => ({ a: cv.getAssetId(coin)!, o: o.oid }));
    if (mine.length) await ex.cancel({ cancels: mine });
  };
  /** Close a bot trade: live sends a reduce-only IOC for what is left; dry books it at px. */
  const closeTrade = async (r: Row, px: number, reason: string) => {
    let exit = px, pnl = r.side * (px - r.entry) * r.sz - BOT.feeDry * r.sz * (r.entry + px) / 2;
    if (mode === "live" && ex && account) {
      await cancelAll(r.coin);
      const p = X.pos.get(r.coin);
      if (p && Math.sign(p.szi) === r.side) {
        const res = await ex.order({ orders: [sideOrder(r.coin, r.side < 0, px * (1 - r.side * BOT.closeSlip), Math.abs(p.szi), true, "Ioc")], grouping: "na" });
        const st = res.response.data.statuses[0];
        if (typeof st === "object" && "filled" in st) exit = Number(st.filled.avgPx);
      }
      pnl = await realized(r);
    }
    db.prepare("UPDATE bot_orders SET state = 'closed', closed_at = ?, exit = ?, pnl = ?, reason = ? WHERE setup_id = ? AND mode = ?")
      .run(now, exit, pnl, reason, r.setup_id, mode);
    log(`bot ${mode}: closed ${r.coin} ${r.side > 0 ? "long" : "short"} (${reason}) at ${exit}, P&L ${pnl.toFixed(2)}`);
  };
  /** Live: realized P&L of a trade = closed P&L minus fees of its coin's fills since it opened. */
  const realized = async (r: Row) => {
    if (!account) return 0;
    const fills = await info.userFillsByTime({ user: account, startTime: r.at - 60_000 });
    return fills.filter((f) => f.coin === r.coin).reduce((s, f) => s + Number(f.closedPnl) - Number(f.fee), 0);
  };

  // Admin: close everything now (and pause).
  const closeReq = Number(meta(db, "bot_close_all") ?? 0);
  if (closeReq > Number(meta(db, `bot_close_all_done_${mode}`) ?? 0)) {
    for (const r of openRows()) {
      try { await closeTrade(r, X.mids.get(r.coin) ?? r.entry, "close_all"); } catch (e) { errors.push(`close ${r.coin}: ${(e as Error).message}`); }
    }
    setMeta(db, `bot_close_all_done_${mode}`, String(closeReq));
  }

  // Exits.
  const setupState = db.prepare("SELECT state, outcome FROM setups WHERE id = ?");
  for (const r of openRows()) {
    const px = X.mids.get(r.coin);
    if (!px) continue;
    const s = setupState.get(r.setup_id) as { state: string; outcome: string | null } | undefined;
    try {
      if (mode === "live") {
        const p = X.pos.get(r.coin);
        if (!p || Math.sign(p.szi) !== r.side) { // gone on the exchange: take-profit, emergency stop or liquidation
          await cancelAll(r.coin); // the other exit order is still resting: it must not touch a later position
          const pnl = await realized(r);
          const reason = r.side * (px - r.tp) >= -Math.abs(r.tp) * 0.002 ? "target" : r.side * (px - r.sl) <= Math.abs(r.sl) * 0.002 ? "stop" : "exchange";
          db.prepare("UPDATE bot_orders SET state = 'closed', closed_at = ?, exit = ?, pnl = ?, reason = ? WHERE setup_id = ? AND mode = ?")
            .run(now, reason === "target" ? r.tp : reason === "stop" ? r.sl : px, pnl, reason, r.setup_id, mode);
          log(`bot live: ${r.coin} closed on the exchange (${reason}), P&L ${pnl.toFixed(2)}`);
          continue;
        }
      } else if (r.side * (px - r.tp) >= 0) { await closeTrade(r, r.tp, "target"); continue; }
      else if (r.side * (px - r.sl) <= 0) { await closeTrade(r, r.sl, "stop"); continue; }
      if (!s || s.state !== "entry") await closeTrade(r, px, `alerts_${s?.outcome ?? "gone"}`);
    } catch (e) { errors.push(`exit ${r.coin}: ${(e as Error).message}`); }
  }

  // Entries.
  const rules = (process.env.HL_BOT_RULES ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const fresh = db.prepare(`SELECT s.id, s.params_id, s.coin, s.side, s.entry, s.target FROM setups s
    WHERE s.state = 'entry' AND s.params_id LIKE 'fresh:%' AND s.entry_at >= ?
      AND NOT EXISTS (SELECT 1 FROM bot_orders b WHERE b.setup_id = s.id AND b.mode = ?) ORDER BY s.entry_at`)
    .all(started, mode) as { id: number; params_id: string; coin: string; side: number; entry: number; target: number }[];
  const skip = (t: (typeof fresh)[number], state: "skipped" | "error", reason: string) => {
    db.prepare("INSERT INTO bot_orders(setup_id, mode, coin, side, rule, state, at, reason) VALUES(?,?,?,?,?,?,?,?)")
      .run(t.id, mode, t.coin, t.side, t.params_id, state, now, reason);
    log(`bot ${mode}: ${state} ${t.coin} (${reason})`);
  };
  for (const t of fresh) {
    if (rules.length && !rules.includes(t.params_id)) { skip(t, "skipped", "rule not followed"); continue; }
    if (paused || halted) continue; // left for later: entered if still fresh when the bot resumes
    const px = X.mids.get(t.coin);
    if (!px || cv.getAssetId(t.coin) === undefined) { skip(t, "skipped", "no market"); continue; }
    if (t.side * (px / t.entry - 1) > BOT.maxSlip) { skip(t, "skipped", "price moved past the entry"); continue; }
    if (t.side * (px - t.target) >= 0) { skip(t, "skipped", "already at target"); continue; }
    const open = openRows();
    if (open.length >= BOT.maxOpen) { skip(t, "skipped", "max open trades"); continue; }
    const margin = equity * BOT.sizePct;
    if (open.reduce((s, r) => s + r.margin, 0) + margin > equity * BOT.maxMarginPct) { skip(t, "skipped", "margin cap"); continue; }
    if (open.some((r) => r.coin === t.coin)) { skip(t, "skipped", "coin already held"); continue; }
    const sz = Number(formatSize((margin * BOT.leverage) / px, cv.getSzDecimals(t.coin)!));
    if (!(sz * px >= BOT.minNotional)) { skip(t, "skipped", "too small"); continue; }
    try {
      let fillPx = px, fillSz = sz;
      const entryOrder = sideOrder(t.coin, t.side > 0, px * (1 + t.side * BOT.maxSlip), sz, false, "Ioc");
      if (mode === "live" && ex) {
        await ex.updateLeverage({ asset: cv.getAssetId(t.coin)!, isCross: false, leverage: BOT.leverage });
        const res = await ex.order({ orders: [entryOrder], grouping: "na" });
        const st = res.response.data.statuses[0];
        if (!(typeof st === "object" && "filled" in st)) { skip(t, "error", `not filled: ${JSON.stringify(st)}`); continue; }
        fillPx = Number(st.filled.avgPx); fillSz = Number(st.filled.totalSz);
      } else log(`bot dry: would send ${JSON.stringify(entryOrder)}`);
      const sl = fillPx * (1 - t.side * BOT.slPct);
      db.prepare(`INSERT INTO bot_orders(setup_id, mode, coin, side, rule, state, at, sz, entry, tp, sl, margin) VALUES(?,?,?,?,?,'open',?,?,?,?,?,?)`)
        .run(t.id, mode, t.coin, t.side, t.params_id, now, fillSz, fillPx, t.target, sl, (fillSz * fillPx) / BOT.leverage);
      const exits = [
        sideOrder(t.coin, t.side < 0, t.target, fillSz, true, "Gtc"),                       // take-profit at the Alerts target
        sideOrder(t.coin, t.side < 0, sl * (1 - t.side * 0.05), fillSz, true, { sl }),       // emergency stop
      ];
      if (mode === "live" && ex) await ex.order({ orders: exits, grouping: "na" });
      else log(`bot dry: would send ${JSON.stringify(exits)}`);
      log(`bot ${mode}: opened ${t.coin} ${t.side > 0 ? "long" : "short"} ${fillSz} at ${fillPx} (target ${t.target}, stop ${sl.toFixed(4)})`);
    } catch (e) {
      errors.push(`entry ${t.coin}: ${(e as Error).message}`);
      // A failed exit order leaves the position without protection: the next round's exit pass still manages it.
      if (!db.prepare("SELECT 1 FROM bot_orders WHERE setup_id = ? AND mode = ?").get(t.id, mode)) skip(t, "error", (e as Error).message.slice(0, 200));
    }
  }

  setMeta(db, "bot_status", JSON.stringify({ ...status, equity, dayStart, paused, halted, open: openRows().length, account,
    error: errors.length ? errors.join(" | ").slice(0, 500) : null }));
  if (errors.length) log(`bot ${mode}: ${errors.join(" | ")}`);
}

/** Start the bot loop (every BOT.tickMs; a round still running is never overlapped). */
export function startBot(db: DatabaseSync, log: (...a: unknown[]) => void) {
  ensureBotTables(db);
  const run = async () => {
    if (running) return;
    running = true;
    try { await botTick(db, log); }
    catch (e) {
      log("bot failed:", (e as Error).message);
      try { setMeta(db, "bot_status", JSON.stringify({ mode: process.env.HL_BOT_MODE ?? "off", at: Date.now(), error: (e as Error).message.slice(0, 500) })); } catch { /* db busy */ }
    } finally { running = false; }
  };
  setInterval(run, BOT.tickMs);
  void run();
}

/** Admin actions from the web: pause, resume, close all (closing also pauses). */
export function botAdminAction(db: DatabaseSync, action: string) {
  if (action === "bot_pause") setMeta(db, "bot_paused", "1");
  else if (action === "bot_resume") setMeta(db, "bot_paused", "0");
  else if (action === "bot_close_all") { setMeta(db, "bot_paused", "1"); setMeta(db, "bot_close_all", String(Date.now())); }
  else return false;
  return true;
}

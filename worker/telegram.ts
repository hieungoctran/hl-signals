// Telegram: posts every Alerts trade (fresh:* rules) to a channel or group when it opens and when it closes.
// Off unless TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set (Railway). The bot must be an admin of the channel/group.
// Only trades from the first run on are posted (no backlog); a message that fails is retried next round.
import type { DatabaseSync } from "node:sqlite";

const TICK_MS = 20_000;
const RULE: Record<string, string> = {
  "fresh:crypto:top5": "Top trader down 10% + crowd",
  "fresh:stocks:top5": "Top trader down 10% + crowd",
  "fresh:crypto:pick": "Admin pick",
  "fresh:stocks:pick": "Admin pick",
  "fresh:crypto:trustdip": "Trust wallet dip",
  "fresh:stocks:trustdip": "Trust wallet dip",
};
const OUTCOME: Record<string, string> = {
  hit_target: "Target hit", basket_tp: "Basket take-profit", manual_close: "Closed by admin", hit_stop: "Stopped out",
  locked_profit: "Profit locked", expired: "Expired", trader_exit: "Trader exited", breakeven: "Breakeven exit (held 8h+ under water)",
};

type Trade = { id: number; params_id: string; coin: string; side: number; entry: number; target: number | null; stop0: number | null;
  entry_at: number; closed_at: number | null; exit: number | null; outcome: string | null; ret: number | null };

const meta = (db: DatabaseSync, k: string) => (db.prepare("SELECT value FROM meta WHERE key = ?").get(k) as { value: string } | undefined)?.value;
const setMeta = (db: DatabaseSync, k: string, v: string) =>
  db.prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const px = (x: number) => (x >= 1000 ? x.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(+x.toPrecision(5)));
const name = (t: Trade) => `${t.coin.startsWith("xyz:") ? t.coin.slice(4) : t.coin}${t.coin.startsWith("xyz:") ? " (stock)" : ""}`;
const rule = (id: string) => RULE[id] ?? id.replace(/^fresh:/, "");
/** Sizing shown in the posts: risk RISK of the balance per trade, 1R = the trade's reference stop (stop0), as the paper account. */
const RISK = 0.01, EXAMPLE = 1000;
const usd0 = (x: number) => `$${x.toLocaleString("en-US", { maximumFractionDigits: x < 100 ? 2 : 0 })}`;
const rDist = (t: Trade) => (t.stop0 && t.stop0 !== t.entry ? Math.abs(t.entry - t.stop0) / t.entry : null);

export function openMessage(t: Trade) {
  const dir = t.side > 0 ? "🟢 LONG" : "🔴 SHORT";
  const tp = t.target ? `${px(t.target)} (${((t.side * (t.target / t.entry - 1)) * 100).toFixed(2)}%)` : "—";
  const d = rDist(t);
  const size = d ? `\nSize: risk 1% of balance = position <b>${((RISK / d) * 100).toFixed(0)}%</b> of balance (e.g. ${usd0(EXAMPLE)}: ${usd0(EXAMPLE * RISK)} risk, ${usd0((EXAMPLE * RISK) / d)} position; 1R = ${(d * 100).toFixed(2)}%)` : "";
  return `${dir} <b>${esc(name(t))}</b>\nEntry: <b>${px(t.entry)}</b>\nTake profit: ${tp}\nStop: none (held)${size}\nRule: ${esc(rule(t.params_id))}\n<a href="https://otterspeed.com/app/alerts">otterspeed.com/app/alerts</a>`;
}

export function closeMessage(t: Trade) {
  const ret = t.ret ?? 0;
  const d = rDist(t), r = d ? ret / d : null;
  const icon = ret > 0 ? "✅" : ret < 0 ? "❌" : "➖";
  return `${icon} <b>${esc(name(t))}</b> ${t.side > 0 ? "Long" : "Short"} closed: <b>${ret >= 0 ? "+" : ""}${(ret * 100).toFixed(2)}%</b>${r != null ? ` (${r >= 0 ? "+" : ""}${r.toFixed(2)}R)` : ""}\n` +
    `${esc(OUTCOME[t.outcome ?? ""] ?? t.outcome ?? "Closed")} · ${px(t.entry)} → ${t.exit != null ? px(t.exit) : "—"}\n` +
    (r != null ? `At 1% risk: ${r >= 0 ? "+" : ""}${(r * RISK * 100).toFixed(2)}% of balance (e.g. ${usd0(EXAMPLE)}: ${r >= 0 ? "+" : "-"}${usd0(Math.abs(r * RISK * EXAMPLE))})\n` : "") +
    `Rule: ${esc(rule(t.params_id))}`;
}

export async function send(token: string, chat: string, text: string) {
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!r.ok) throw new Error(`telegram ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

/** One round: post new entries, then new closes. Cursors are (time, id), since one round opens or closes many trades
 * at the same millisecond (a basket close). Exported for tests (post is replaceable). */
export async function telegramTick(db: DatabaseSync, post: (text: string) => Promise<void>) {
  const cols = "id, params_id, coin, side, entry, target, stop0, entry_at, closed_at, exit_px AS exit, outcome, ret";
  if (meta(db, "tg_entry") === undefined) { // first run: start from now
    const m = (db.prepare("SELECT COALESCE(MAX(id), 0) m FROM setups").get() as { m: number }).m;
    setMeta(db, "tg_entry", `${Date.now()}:${m}`); setMeta(db, "tg_close", `${Date.now()}:${m}`);
    return 0;
  }
  let sent = 0;
  for (const [key, col, where] of [["tg_entry", "entry_at", "state IN ('entry', 'closed')"], ["tg_close", "closed_at", "state = 'closed'"]] as const) {
    const [t0, id0] = meta(db, key)!.split(":").map(Number);
    for (const t of db.prepare(`SELECT ${cols} FROM setups WHERE params_id LIKE 'fresh:%' AND entry_at IS NOT NULL AND ${where}
        AND (${col} > ? OR (${col} = ? AND id > ?)) ORDER BY ${col}, id`).all(t0, t0, id0) as Trade[]) {
      await post(key === "tg_entry" ? openMessage(t) : closeMessage(t)); sent++;
      setMeta(db, key, `${t[col]}:${t.id}`);
    }
  }
  return sent;
}

export function startTelegram(db: DatabaseSync, log: (...a: unknown[]) => void) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim(), chat = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chat) return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { const n = await telegramTick(db, (text) => send(token, chat, text)); if (n) log(`telegram: ${n} posted`); }
    catch (e) { log("telegram failed:", (e as Error).message); }
    finally { running = false; }
  };
  setInterval(run, TICK_MS);
  // One message per worker start, so a wrong token or chat id shows up right away (in the channel or in the log).
  send(token, chat, "✅ OtterSpeed Alerts connected. New Alerts trades will be posted here when they open and close.")
    .then(() => log("telegram: connected message sent"), (e) => log("telegram failed:", (e as Error).message))
    .finally(() => void run());
  log("telegram: posting Alerts trades");
}

/**
 * The daily trust review (worker/trust-review.ts) to a private admin chat: TELEGRAM_ADMIN_CHAT_ID (never the public
 * channel: it names wallets). Sends the newest stored review once; a failed send is retried next round.
 */
export async function sendTrustReview(db: DatabaseSync, message: (json: string) => string, log: (...a: unknown[]) => void) {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim(), chat = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
  if (!token || !chat) return;
  const row = db.prepare("SELECT day, json FROM trust_reviews ORDER BY day DESC LIMIT 1").get() as { day: string; json: string } | undefined;
  if (!row || meta(db, "tg_trust_review") === row.day) return;
  try { await send(token, chat, message(row.json)); setMeta(db, "tg_trust_review", row.day); log(`telegram: trust review ${row.day} sent to admin chat`); }
  catch (e) { log("telegram trust review failed:", (e as Error).message); }
}

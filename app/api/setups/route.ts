import { connection } from "next/server";
import { isAdmin } from "@/lib/auth";
import { FREE_LIMITS, viewer, type Gate } from "@/lib/entitlements";
import { getSetups } from "@/lib/queries";

/**
 * Alerts. Premium and trial get everything; Free gets the best-performing open entries in full (by profit now)
 * and only a count of the others (cut here, so the API can't be used to see them). The page says it is a sample.
 */
export async function GET() {
  await connection();
  const { user, tier, full } = await viewer();
  const got = getSetups();
  if (!got) return Response.json({ error: "not ready" }, { status: 503 });
  // The ★ traders' wallets are for admins only (to open the trader); everyone else gets the rows without them.
  const admin = isAdmin(user);
  const data = admin ? got : { ...got, stars: (got.stars ?? []).map((r) => ({ ...r, addresses: undefined })) };
  if (full) return Response.json({ ...data, gate: { tier, full, locked: {}, admin } satisfies Gate });

  // Profit now, for a row with a price to measure from (null when there is none).
  const gain = (side: number, from: number | null | undefined, px: number | null | undefined) => (from && px ? side * (px / from - 1) : null);
  const byGain = <T,>(xs: T[], g: (x: T) => number | null) => [...xs].sort((a, b) => (g(b) ?? -1e9) - (g(a) ?? -1e9));
  // One alert can be logged more than once; count tickers, best profit first.
  const shown = new Set<string>();
  for (const r of byGain(data.open, (x) => gain(x.side, x.entry, x.mark_px))) {
    if (shown.size >= FREE_LIMITS.setups) break;
    shown.add(`${r.coin}|${r.side}`);
  }
  const visible = (r: { coin: string; side: number; state: string }) => r.state !== "entry" || shown.has(`${r.coin}|${r.side}`);
  const open = byGain(data.open.filter(visible), (x) => gain(x.side, x.entry, x.mark_px));
  const hidden = new Set(data.open.filter((r) => !visible(r)).map((r) => `${r.coin}|${r.side}`)).size;

  // Watching Pro Trade: the rows the board shows (one per coin and side, none for a coin with an entry shown,
  // then the ★ coins not shown yet), best profit first (newest among those without one); Free gets watchShare, at least one.
  const openCoins = new Set(open.map((r) => r.coin));
  const items: { key: string; at: number; star: boolean; g: number | null }[] = [];
  const seen = new Set<string>();
  for (const r of data.watching) {
    const key = `${r.coin}|${r.side}`;
    if (openCoins.has(r.coin) || seen.has(key)) continue;
    seen.add(key); items.push({ key, at: r.watch_at, star: false, g: gain(r.side, r.entry, r.mark_px) });
  }
  const shownCoins = new Set([...openCoins, ...items.map((i) => i.key.split("|")[0])]);
  for (const st of data.stars ?? []) {
    if (shownCoins.has(st.coin)) continue;
    shownCoins.add(st.coin); items.push({ key: st.coin, at: st.at, star: true, g: gain(st.side, st.entry_px ?? st.px, st.mark_px) });
  }
  items.sort((a, b) => (b.g ?? -1e9) - (a.g ?? -1e9) || b.at - a.at);
  const rank = new Map(items.map((i, n) => [i.star ? `★${i.key}` : i.key, n]));
  const keep = items.length ? Math.max(1, Math.floor(items.length * FREE_LIMITS.watchShare)) : 0;
  const kept = new Set(items.slice(0, keep).map((i) => (i.star ? `★${i.key}` : i.key)));
  const lockedWatch = items.length - keep;
  return Response.json({
    // A crypto signal waiting for its dip: free users see that it waits, not the wait price.
    ...data, open, history: data.history.filter(visible), stats: [],
    stars: (data.stars ?? []).filter((r) => kept.has(`★${r.coin}`)).sort((a, b) => (rank.get(`★${a.coin}`) ?? 0) - (rank.get(`★${b.coin}`) ?? 0)),
    watching: data.watching.filter((r) => kept.has(`${r.coin}|${r.side}`))
      .sort((a, b) => (rank.get(`${a.coin}|${a.side}`) ?? 0) - (rank.get(`${b.coin}|${b.side}`) ?? 0)).map((r) => (r.params_id.startsWith("fresh:")
      ? { ...r, entry_lo: null, entry_hi: null, crowd_entry: null, entry: null, stop: null, target: null, stop0: null } : r)),
    gate: { tier, full, locked: { open: hidden, watch: lockedWatch }, admin } satisfies Gate,
  });
}

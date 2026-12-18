// Admin trust wallets (not the trader trust score in trust.ts): marked by an admin on the web (users.db, table admin_trust). The worker keeps them polled
// (traders.active = 2 when they are not followed anyway, so they never count in Signals or the consensus rules)
// and fresh-rules.ts enters every new position they open. The list is copied to meta.admin_trust for the rules.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const USERS_DB = resolve(process.env.HL_USERS_DB_PATH ?? "data/users.db");
/** traders.active value for a wallet followed only because an admin trusts it. */
export const TRUST_ONLY = 2;

/** The marked wallets (lowercase), or null when users.db can't be read (the last known list is kept then). */
export function readTrusted(): string[] | null {
  if (!existsSync(USERS_DB)) return [];
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB, { readOnly: true });
    udb.exec("PRAGMA busy_timeout = 2000");
    if (!udb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'admin_trust'").get()) return [];
    return (udb.prepare("SELECT address FROM admin_trust").all() as { address: string }[]).map((r) => r.address.toLowerCase());
  } catch {
    return null;
  } finally {
    udb?.close();
  }
}

/** The marked wallets with their notes (for the daily trust review), or null when users.db can't be read. */
export function readTrustNotes(): { address: string; note: string | null }[] | null {
  if (!existsSync(USERS_DB)) return [];
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB, { readOnly: true });
    udb.exec("PRAGMA busy_timeout = 2000");
    if (!udb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'admin_trust'").get()) return [];
    return (udb.prepare("SELECT address, note FROM admin_trust ORDER BY at").all() as { address: string; note: string | null }[])
      .map((r) => ({ address: r.address.toLowerCase(), note: r.note }));
  } catch {
    return null;
  } finally {
    udb?.close();
  }
}

/** Keep the trusted wallets polled and the rest of the trust-only rows switched off. Returns the list in force. */
export function syncTrusted(db: DatabaseSync, tx: (fn: () => void) => void, now = Date.now()): string[] {
  const list = readTrusted();
  if (list === null) return JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'admin_trust'").get() as { value: string } | undefined)?.value ?? "[]");
  const want = new Set(list);
  tx(() => {
    for (const { address } of db.prepare("SELECT address FROM traders WHERE active = ?").all(TRUST_ONLY) as { address: string }[]) {
      if (want.has(address)) continue;
      db.prepare("UPDATE traders SET active = 0, last_polled = NULL, last_polled_xyz = NULL WHERE address = ?").run(address);
      db.prepare("DELETE FROM positions WHERE address = ?").run(address);
    }
    for (const a of want) {
      const t = db.prepare("SELECT active FROM traders WHERE address = ?").get(a) as { active: number } | undefined;
      // A wallet followed anyway (active = 1) stays as it is; otherwise it is polled from scratch (first read learns the book).
      if (!t) db.prepare(`INSERT INTO traders(address, score, source, active, updated_at) VALUES(?, 0, 'admin', ?, ?)`).run(a, TRUST_ONLY, now);
      else if (t.active === 0) db.prepare("UPDATE traders SET active = ?, last_polled = NULL, last_polled_xyz = NULL WHERE address = ?").run(TRUST_ONLY, a);
    }
    db.prepare("INSERT INTO meta(key, value) VALUES('admin_trust', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(list));
  });
  return list;
}

/**
 * Admin requests made on the web since the last one handled (users.db admin_actions; the last id is kept in
 * meta.admin_action_id). Requests older than 10 minutes are skipped, so a worker that was down doesn't act on them late.
 */
export function takeAdminActions(db: DatabaseSync, now = Date.now()): { id: number; action: string; by_user: string }[] {
  if (!existsSync(USERS_DB)) return [];
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB, { readOnly: true });
    udb.exec("PRAGMA busy_timeout = 2000");
    if (!udb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'admin_actions'").get()) return [];
    const last = Number((db.prepare("SELECT value FROM meta WHERE key = 'admin_action_id'").get() as { value: string } | undefined)?.value ?? 0);
    const rows = udb.prepare("SELECT id, action, by_user, at FROM admin_actions WHERE id > ? ORDER BY id").all(last) as
      { id: number; action: string; by_user: string; at: number }[];
    if (!rows.length) return [];
    db.prepare("INSERT INTO meta(key, value) VALUES('admin_action_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(rows.at(-1)!.id));
    return rows.filter((r) => now - r.at <= 10 * 60_000);
  } catch {
    return [];
  } finally {
    udb?.close();
  }
}

/**
 * One time (Dec 13, 2026): the admin trust list becomes only these wallets (Loco first). Written to users.db, where the
 * web keeps the list; done once per key (meta in hl.db), and retried next start if users.db can't be written.
 */
export function setTrustListOnce(db: DatabaseSync, key: string, wallets: { address: string; note: string }[], log: (...a: unknown[]) => void, now = Date.now()) {
  if (db.prepare("SELECT 1 FROM meta WHERE key = ?").get(key)) return;
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB);
    udb.exec("PRAGMA busy_timeout = 5000");
    udb.exec(`CREATE TABLE IF NOT EXISTS admin_trust (address TEXT PRIMARY KEY, note TEXT, by_user TEXT NOT NULL, at INTEGER NOT NULL)`);
    udb.exec("BEGIN");
    const removed = udb.prepare("DELETE FROM admin_trust").run().changes;
    for (const w of wallets) udb.prepare("INSERT INTO admin_trust(address, note, by_user, at) VALUES(?,?,?,?)").run(w.address.toLowerCase(), w.note, "system", now);
    udb.exec("COMMIT");
    db.prepare("INSERT INTO meta(key, value) VALUES(?, ?)").run(key, String(now));
    log(`admin trust list reset: ${removed} removed, now ${wallets.map((w) => w.note).join(", ")}`);
  } catch (e) {
    try { udb?.exec("ROLLBACK"); } catch { /* not in a transaction */ }
    log("admin trust list reset failed, will retry:", (e as Error).message);
  } finally {
    udb?.close();
  }
}

/** One time per key: add these wallets to the admin trust list (users.db), keeping the ones already there. */
export function addTrustOnce(db: DatabaseSync, key: string, wallets: { address: string; note: string }[], log: (...a: unknown[]) => void, now = Date.now()) {
  if (db.prepare("SELECT 1 FROM meta WHERE key = ?").get(key)) return;
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB);
    udb.exec("PRAGMA busy_timeout = 5000");
    udb.exec(`CREATE TABLE IF NOT EXISTS admin_trust (address TEXT PRIMARY KEY, note TEXT, by_user TEXT NOT NULL, at INTEGER NOT NULL)`);
    let added = 0;
    for (const w of wallets) added += Number(udb.prepare("INSERT OR IGNORE INTO admin_trust(address, note, by_user, at) VALUES(?,?,?,?)")
      .run(w.address.toLowerCase(), w.note, "system", now).changes);
    db.prepare("INSERT INTO meta(key, value) VALUES(?, ?)").run(key, String(now));
    log(`admin trust: ${added} added (${wallets.map((w) => w.note).join(", ")})`);
  } catch (e) {
    log("admin trust add failed, will retry:", (e as Error).message);
  } finally {
    udb?.close();
  }
}

/** One time per key: take these wallets off the admin trust list (users.db). Open Alerts trades from them run on as they are. */
export function removeTrustOnce(db: DatabaseSync, key: string, wallets: { address: string; note: string }[], log: (...a: unknown[]) => void, now = Date.now()) {
  if (db.prepare("SELECT 1 FROM meta WHERE key = ?").get(key)) return;
  let udb: DatabaseSync | null = null;
  try {
    udb = new DatabaseSync(USERS_DB);
    udb.exec("PRAGMA busy_timeout = 5000");
    udb.exec(`CREATE TABLE IF NOT EXISTS admin_trust (address TEXT PRIMARY KEY, note TEXT, by_user TEXT NOT NULL, at INTEGER NOT NULL)`);
    let removed = 0;
    for (const w of wallets) removed += Number(udb.prepare("DELETE FROM admin_trust WHERE address = ?").run(w.address.toLowerCase()).changes);
    db.prepare("INSERT INTO meta(key, value) VALUES(?, ?)").run(key, String(now));
    log(`admin trust: ${removed} removed (${wallets.map((w) => w.note).join(", ")})`);
  } catch (e) {
    log("admin trust remove failed, will retry:", (e as Error).message);
  } finally {
    udb?.close();
  }
}

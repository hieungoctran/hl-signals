// Accounts: users and login sessions in their own SQLite file (data/users.db), kept apart from the
// market data the worker writes. Passwords are hashed with scrypt; the browser only ever holds a
// random session token in an httpOnly cookie, and the server stores just its SHA-256.
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { cookies } from "next/headers";

const DB_PATH = resolve(process.env.HL_USERS_DB_PATH ?? "data/users.db");
export const SESSION_COOKIE = "hl_session";
const SESSION_DAYS = 30;
/** New accounts start on Free. Older accounts keep the trial they signed up with until it ends. */
export const TRIAL_DAYS = 0;
const DAY = 86_400_000;

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

let db: DatabaseSync | null = null;
function usersDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash  TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      trial_ends_at INTEGER NOT NULL,
      terms_accepted_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    -- Stats for the admin page: every sign-in, one row per user per active day, every Premium change.
    CREATE TABLE IF NOT EXISTS logins (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      at      INTEGER NOT NULL,
      method  TEXT NOT NULL  -- password | google | signup | google_signup
    );
    CREATE INDEX IF NOT EXISTS idx_logins_at ON logins(at);
    CREATE TABLE IF NOT EXISTS activity (
      day     TEXT NOT NULL,     -- YYYY-MM-DD, Vietnam time
      user_id INTEGER NOT NULL,
      PRIMARY KEY (day, user_id)
    );
    -- Tier changes made by an admin on the Admin page: who, when, from what to what.
    -- Wallets an admin marked "Admin trust": the worker enters every new position they open (worker/admin-trust.ts reads this).
    CREATE TABLE IF NOT EXISTS admin_trust (
      address TEXT PRIMARY KEY,   -- lowercase 0x address
      note    TEXT,
      by_user TEXT NOT NULL,
      at      INTEGER NOT NULL
    );
    -- Requests from an admin for the worker (it runs them in order and remembers the last id in hl.db meta).
    CREATE TABLE IF NOT EXISTS admin_actions (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      action  TEXT NOT NULL,      -- close_basket: close every open Alerts trade at market
      by_user TEXT NOT NULL,
      at      INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tier_changes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      at         INTEGER NOT NULL,
      by_user    TEXT NOT NULL,
      from_tier  TEXT NOT NULL,
      to_tier    TEXT NOT NULL,
      until      INTEGER           -- Premium or trial end; NULL for Free
    );
    CREATE TABLE IF NOT EXISTS premium_events (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      at      INTEGER NOT NULL,
      days    INTEGER NOT NULL,  -- <= 0 means removed
      source  TEXT NOT NULL      -- admin | whop
    );
    -- Whop payments that granted Premium, one row per payment (its id makes webhook retries harmless).
    CREATE TABLE IF NOT EXISTS whop_payments (
      id            TEXT PRIMARY KEY,  -- pay_…
      user_id       INTEGER NOT NULL,
      membership_id TEXT,              -- mem_…: renewals of the same subscription share it
      period        TEXT NOT NULL,     -- month | year
      amount        TEXT,
      currency      TEXT,
      at            INTEGER NOT NULL,
      refunded_at   INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_whop_payments_user ON whop_payments(user_id);
    CREATE INDEX IF NOT EXISTS idx_whop_payments_mem ON whop_payments(membership_id);
  `);
  const cols = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("google_sub")) {
    db.exec("ALTER TABLE users ADD COLUMN google_sub TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_sub)");
  }
  // Premium: paid-through date, plus the billing fields the Whop webhook fills in.
  for (const [col, type] of [["premium_until", "INTEGER"], ["stripe_customer_id", "TEXT"], ["stripe_subscription_id", "TEXT"], ["subscription_status", "TEXT"],
    ["whop_membership_id", "TEXT"], ["billing_period", "TEXT"]]) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
  }
  return db;
}

export type User = { id: number; username: string; email: string; created_at: number; trial_ends_at: number; premium_until: number | null };

// ---------------------------------------------------------------- passwords

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(pw, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function checkPassword(pw: string, stored: string): Promise<boolean> {
  if (!stored.startsWith("scrypt$")) return false; // Google-only account: no password set
  const [, salt, key] = stored.split("$");
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(pw, Buffer.from(salt, "base64"), expected.length);
  return timingSafeEqual(actual, expected);
}

// A fixed hash to compare against when the account doesn't exist, so timing doesn't reveal that.
const DUMMY = hashPassword("not-a-real-password");

// ---------------------------------------------------------------- validation

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SignupInput = { username: string; email: string; password: string; confirm: string; terms: boolean };

export function validateSignup(i: SignupInput): Record<string, string> {
  const e: Record<string, string> = {};
  if (!USERNAME_RE.test(i.username)) e.username = "3–20 characters: letters, numbers or _";
  if (!EMAIL_RE.test(i.email) || i.email.length > 254) e.email = "Enter a valid email";
  if (i.password.length < 8) e.password = "At least 8 characters";
  else if (i.password.length > 200) e.password = "That's too long";
  if (i.confirm !== i.password) e.confirm = "Passwords don't match";
  if (!i.terms) e.terms = "Please accept the Terms and Privacy Policy";
  return e;
}

// ---------------------------------------------------------------- accounts + sessions

export async function createUser(i: SignupInput): Promise<{ user?: User; errors?: Record<string, string> }> {
  const d = usersDb();
  const taken = d.prepare("SELECT username = ? COLLATE NOCASE u, email = ? COLLATE NOCASE e FROM users WHERE username = ? OR email = ?")
    .all(i.username, i.email, i.username, i.email) as { u: number; e: number }[];
  const errors: Record<string, string> = {};
  if (taken.some((t) => t.u)) errors.username = "That username is taken";
  if (taken.some((t) => t.e)) errors.email = "An account with this email already exists — sign in instead";
  if (Object.keys(errors).length) return { errors };
  const now = Date.now();
  const hash = await hashPassword(i.password);
  const r = d.prepare(`INSERT INTO users(username, email, pass_hash, created_at, trial_ends_at, terms_accepted_at)
    VALUES(?,?,?,?,?,?)`).run(i.username, i.email.toLowerCase(), hash, now, now + TRIAL_DAYS * DAY, now);
  return { user: getUserById(Number(r.lastInsertRowid))! };
}

export function getUserByUsername(username: string): User | null {
  return (usersDb().prepare("SELECT id, username, email, created_at, trial_ends_at, premium_until FROM users WHERE username = ?").get(username) as User | undefined) ?? null;
}
function getUserById(id: number): User | null {
  return (usersDb().prepare("SELECT id, username, email, created_at, trial_ends_at, premium_until FROM users WHERE id=?").get(id) as User | undefined) ?? null;
}

/** Sign in with username or email. */
export async function verifyLogin(login: string, password: string): Promise<User | null> {
  const row = usersDb().prepare("SELECT id, pass_hash FROM users WHERE username = ? OR email = ?")
    .get(login.trim(), login.trim().toLowerCase()) as { id: number; pass_hash: string } | undefined;
  if (!row || !row.pass_hash.startsWith("scrypt$")) { await checkPassword(password, await DUMMY); return null; }
  return (await checkPassword(password, row.pass_hash)) ? getUserById(row.id) : null;
}

/**
 * Sign in with a Google identity. Order: the account already linked to this Google user, else an
 * account with the same (Google-verified) email gets linked, else a new account is created.
 */
export function userFromGoogle(g: { sub: string; email: string; name?: string }): User {
  const d = usersDb();
  const linked = d.prepare("SELECT id FROM users WHERE google_sub=?").get(g.sub) as { id: number } | undefined;
  if (linked) return getUserById(linked.id)!;
  const byEmail = d.prepare("SELECT id FROM users WHERE email=?").get(g.email.toLowerCase()) as { id: number } | undefined;
  if (byEmail) {
    d.prepare("UPDATE users SET google_sub=? WHERE id=?").run(g.sub, byEmail.id);
    return getUserById(byEmail.id)!;
  }
  // Username from the email's local part, made unique with a number if needed.
  const base = (g.email.split("@")[0].replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 16) || "trader").padEnd(3, "_");
  let username = base;
  for (let i = 2; d.prepare("SELECT 1 FROM users WHERE username=?").get(username); i++) username = `${base}${i}`.slice(0, 20);
  const now = Date.now();
  const r = d.prepare(`INSERT INTO users(username, email, pass_hash, created_at, trial_ends_at, terms_accepted_at, google_sub)
    VALUES(?,?,?,?,?,?,?)`).run(username, g.email.toLowerCase(), "", now, now + TRIAL_DAYS * DAY, now, g.sub);
  return getUserById(Number(r.lastInsertRowid))!;
}

const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");

export type LoginMethod = "password" | "google" | "signup" | "google_signup";

export async function startSession(userId: number, method: LoginMethod) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const d = usersDb();
  d.prepare("INSERT INTO logins(user_id, at, method) VALUES(?,?,?)").run(userId, now, method);
  markActive(userId, now);
  d.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  d.prepare("INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)")
    .run(tokenHash(token), userId, now, now + SESSION_DAYS * DAY);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_DAYS * 86_400,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function endSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) usersDb().prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash(token));
  store.delete(SESSION_COOKIE);
}

/** Admins are listed in ADMIN_USERS (comma-separated usernames or emails, case-insensitive). */
/** Admin trust wallets, newest first. */
export type TrustRow = { address: string; note: string | null; by_user: string; at: number };
export function listTrust(): TrustRow[] {
  return usersDb().prepare("SELECT address, note, by_user, at FROM admin_trust ORDER BY at DESC").all() as TrustRow[];
}
export function isTrusted(address: string): boolean {
  return !!usersDb().prepare("SELECT 1 FROM admin_trust WHERE address = ?").get(address.toLowerCase());
}
/** Mark (on) or unmark a wallet. The address must look like a Hyperliquid wallet (0x + 40 hex). */
export function setTrust(address: string, on: boolean, by: string, note?: string | null): boolean {
  const a = address.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(a)) return false;
  if (on) usersDb().prepare(`INSERT INTO admin_trust(address, note, by_user, at) VALUES(?,?,?,?)
    ON CONFLICT(address) DO UPDATE SET note = excluded.note`).run(a, note?.trim() || null, by, Date.now());
  else usersDb().prepare("DELETE FROM admin_trust WHERE address = ?").run(a);
  return true;
}

/** Ask the worker to close every open Alerts trade at market (it picks this up within a few seconds). */
export function requestBasketClose(by: string): number {
  return Number(usersDb().prepare("INSERT INTO admin_actions(action, by_user, at) VALUES('close_basket', ?, ?)").run(by, Date.now()).lastInsertRowid);
}

/** Ask the worker to close one open Alerts trade at market (by its setups id). */
export function requestTradeClose(by: string, id: number): number {
  return Number(usersDb().prepare("INSERT INTO admin_actions(action, by_user, at) VALUES(?, ?, ?)").run(`close_trade:${id}`, by, Date.now()).lastInsertRowid);
}

/** Ask the worker to open an Alerts trade on a Watching Pro Trade row (admin pick), at market. */
export function requestPick(by: string, coin: string, side: number): number {
  return Number(usersDb().prepare("INSERT INTO admin_actions(action, by_user, at) VALUES(?, ?, ?)").run(`pick:${side}:${coin}`, by, Date.now()).lastInsertRowid);
}

export function isAdmin(u: Pick<User, "username" | "email"> | null): boolean {
  if (!u) return false;
  const list = (process.env.ADMIN_USERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes(u.username.toLowerCase()) || list.includes(u.email.toLowerCase());
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = usersDb().prepare("SELECT user_id FROM sessions WHERE token_hash=? AND expires_at > ?")
    .get(tokenHash(token), Date.now()) as { user_id: number } | undefined;
  if (!row) return null;
  markActive(row.user_id);
  return getUserById(row.user_id);
}

// Days are counted in Vietnam time (UTC+7), where the admin is.
const TZ_MS = 7 * 3_600_000;
export const vnDay = (t: number) => new Date(t + TZ_MS).toISOString().slice(0, 10);

/** One row per user per day they used the app; remembered in memory so it writes once a day. */
const seenToday = new Map<number, string>();
function markActive(userId: number, now = Date.now()) {
  const day = vnDay(now);
  if (seenToday.get(userId) === day) return;
  seenToday.set(userId, day);
  usersDb().prepare("INSERT OR IGNORE INTO activity(day, user_id) VALUES(?,?)").run(day, userId);
}

// ---------------------------------------------------------------- brute-force brake

const attempts = new Map<string, { n: number; until: number }>();
/** At most 10 tries per key per 15 minutes. Returns seconds to wait, or 0. */
export function throttle(key: string): number {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) { attempts.set(key, { n: 1, until: now + 15 * 60_000 }); return 0; }
  a.n++;
  return a.n > 10 ? Math.ceil((a.until - now) / 1000) : 0;
}

/** Only accept form posts from our own pages. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin || origin === `${req.headers.get("x-forwarded-proto") ?? "http"}://${req.headers.get("host")}`;
}

export const clientIp = (req: Request) =>
  req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";

// ---------------------------------------------------------------- admin: accounts and manual Premium

export type UserListRow = User & { subscription_status: string | null; whop_membership_id: string | null; billing_period: string | null };

export function listUsers(): UserListRow[] {
  return usersDb().prepare(`SELECT id, username, email, created_at, trial_ends_at, premium_until, subscription_status, whop_membership_id, billing_period
    FROM users ORDER BY created_at DESC LIMIT 500`).all() as UserListRow[];
}

/** Add days of Premium (from now, or from the current paid-through date if later); days <= 0 revokes it. */
export function grantPremium(username: string, days: number): User | null {
  const d = usersDb();
  const u = d.prepare("SELECT id, premium_until FROM users WHERE username = ?").get(username) as { id: number; premium_until: number | null } | undefined;
  if (!u) return null;
  const now = Date.now();
  const until = days <= 0 ? null : Math.max(now, u.premium_until ?? 0) + days * DAY;
  d.prepare("UPDATE users SET premium_until = ? WHERE id = ?").run(until, u.id);
  d.prepare("INSERT INTO premium_events(user_id, at, days, source) VALUES(?,?,?,?)").run(u.id, now, days, "admin");
  return getUserById(u.id);
}

/** Admin: put an account on a tier now. premium: for days (null = no end); trial: days from now; free: trial and Premium end now.
 * A Whop subscription that renews later grants Premium again: cancel it on Whop to keep the change. */
export const FOREVER_MS = 100 * 365 * DAY;
export function setTier(username: string, tier: "premium" | "trial" | "free", days: number | null, by: string, fromTier: string): User | null {
  const d = usersDb();
  const u = d.prepare("SELECT id, trial_ends_at FROM users WHERE username = ?").get(username) as { id: number; trial_ends_at: number } | undefined;
  if (!u) return null;
  const now = Date.now();
  let until: number | null = null;
  if (tier === "premium") {
    until = days === null ? now + FOREVER_MS : now + days * DAY;
    d.prepare("UPDATE users SET premium_until = ? WHERE id = ?").run(until, u.id);
    d.prepare("INSERT INTO premium_events(user_id, at, days, source) VALUES(?,?,?,?)").run(u.id, now, days === null ? 36500 : days, "admin");
  } else {
    until = tier === "trial" ? now + (days ?? 7) * DAY : null;
    d.prepare("UPDATE users SET premium_until = NULL, trial_ends_at = ? WHERE id = ?").run(tier === "trial" ? until : Math.min(u.trial_ends_at, now), u.id);
    d.prepare("INSERT INTO premium_events(user_id, at, days, source) VALUES(?,?,?,?)").run(u.id, now, 0, "admin");
  }
  d.prepare("INSERT INTO tier_changes(user_id, at, by_user, from_tier, to_tier, until) VALUES(?,?,?,?,?,?)").run(u.id, now, by, fromTier, tier, until);
  return getUserById(u.id);
}

// ---------------------------------------------------------------- billing (Whop)

export type BillingPeriod = "month" | "year";
const PERIOD_DAYS: Record<BillingPeriod, number> = { month: 30, year: 365 };

/** Has this account ever paid? The discounted first month is for accounts that haven't. */
export function hasPaid(userId: number): boolean {
  return !!usersDb().prepare("SELECT 1 FROM whop_payments WHERE user_id = ? LIMIT 1").get(userId);
}

export type Billing = { membershipId: string | null; period: BillingPeriod | null; status: string | null };
export function billingOf(userId: number): Billing {
  const r = usersDb().prepare("SELECT whop_membership_id, billing_period, subscription_status FROM users WHERE id = ?").get(userId) as
    { whop_membership_id: string | null; billing_period: BillingPeriod | null; subscription_status: string | null } | undefined;
  return { membershipId: r?.whop_membership_id ?? null, period: r?.billing_period ?? null, status: r?.subscription_status ?? null };
}

export type PaymentResult = "granted" | "duplicate" | "unknown_user";

/**
 * A Whop payment went through: extend Premium by one period from whichever is later, now or the current end.
 * The user comes from the checkout's metadata, or for renewals from the subscription seen before.
 */
export function applyWhopPayment(p: { paymentId: string; userId: number | null; membershipId: string | null; period: BillingPeriod;
  amount: string | null; currency: string | null }): PaymentResult {
  const d = usersDb();
  if (d.prepare("SELECT 1 FROM whop_payments WHERE id = ?").get(p.paymentId)) return "duplicate";
  let userId = p.userId && d.prepare("SELECT 1 FROM users WHERE id = ?").get(p.userId) ? p.userId : null;
  if (!userId && p.membershipId) {
    const r = d.prepare("SELECT user_id FROM whop_payments WHERE membership_id = ? ORDER BY at DESC LIMIT 1").get(p.membershipId) as { user_id: number } | undefined;
    userId = r?.user_id ?? null;
  }
  if (!userId) return "unknown_user";
  const now = Date.now(), days = PERIOD_DAYS[p.period];
  const u = d.prepare("SELECT premium_until FROM users WHERE id = ?").get(userId) as { premium_until: number | null };
  d.exec("BEGIN");
  try {
    d.prepare("INSERT INTO whop_payments(id, user_id, membership_id, period, amount, currency, at) VALUES(?,?,?,?,?,?,?)")
      .run(p.paymentId, userId, p.membershipId, p.period, p.amount, p.currency, now);
    d.prepare("UPDATE users SET premium_until = ?, whop_membership_id = COALESCE(?, whop_membership_id), billing_period = ?, subscription_status = 'active' WHERE id = ?")
      .run(Math.max(now, u.premium_until ?? 0) + days * DAY, p.membershipId, p.period, userId);
    d.prepare("INSERT INTO premium_events(user_id, at, days, source) VALUES(?,?,?,?)").run(userId, now, days, "whop");
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  return "granted";
}

/** A Whop payment was refunded or disputed: Premium ends now. Returns the user it applied to, if any. */
export function revokeWhopPayment(paymentId: string, status: "refunded" | "disputed"): number | null {
  const d = usersDb();
  const r = d.prepare("SELECT user_id, refunded_at FROM whop_payments WHERE id = ?").get(paymentId) as { user_id: number; refunded_at: number | null } | undefined;
  if (!r || r.refunded_at) return null;
  const now = Date.now();
  d.prepare("UPDATE whop_payments SET refunded_at = ? WHERE id = ?").run(now, paymentId);
  d.prepare("UPDATE users SET premium_until = ?, subscription_status = ? WHERE id = ? AND premium_until > ?").run(now, status, r.user_id, now);
  d.prepare("INSERT INTO premium_events(user_id, at, days, source) VALUES(?,?,?,?)").run(r.user_id, now, 0, "whop");
  return r.user_id;
}

/** Cap every account's trial at 7 days from signup (never lengthens one). Returns how many changed. */
export function capTrials(): number {
  const r = usersDb().prepare("UPDATE users SET trial_ends_at = created_at + ? WHERE trial_ends_at > created_at + ?")
    .run(7 * DAY, 7 * DAY);
  return Number(r.changes);
}

// ---------------------------------------------------------------- admin: stats

export type DayStats = { day: string; signups: number; signins: number; active: number; premium: number };

/** Per-day counts for the last `days` days (Vietnam time), newest first. */
export function dailyStats(days = 30): DayStats[] {
  const d = usersDb();
  const since = Date.now() - days * DAY;
  const byDay = (sql: string) => new Map((d.prepare(sql).all(TZ_MS, since) as { day: string; n: number }[]).map((r) => [r.day, r.n]));
  const signups = byDay("SELECT date((created_at + ?) / 1000, 'unixepoch') day, COUNT(*) n FROM users WHERE created_at >= ? GROUP BY day");
  const signins = byDay("SELECT date((at + ?) / 1000, 'unixepoch') day, COUNT(*) n FROM logins WHERE method IN ('password','google') AND at >= ? GROUP BY day");
  const premium = byDay("SELECT date((at + ?) / 1000, 'unixepoch') day, COUNT(DISTINCT user_id) n FROM premium_events WHERE days > 0 AND at >= ? GROUP BY day");
  const active = new Map((d.prepare("SELECT day, COUNT(*) n FROM activity WHERE day >= ? GROUP BY day").all(vnDay(since)) as { day: string; n: number }[]).map((r) => [r.day, r.n]));
  const out: DayStats[] = [];
  for (let i = 0; i < days; i++) {
    const day = vnDay(Date.now() - i * DAY);
    out.push({ day, signups: signups.get(day) ?? 0, signins: signins.get(day) ?? 0, active: active.get(day) ?? 0, premium: premium.get(day) ?? 0 });
  }
  return out;
}

/** When each kind of tracking started, so the page can say "no data before this". */
export function statsSince() {
  const d = usersDb();
  const first = (sql: string) => (d.prepare(sql).get() as { t: number | null }).t;
  return { signups: first("SELECT MIN(created_at) t FROM users"), logins: first("SELECT MIN(at) t FROM logins") };
}

export function allUsersForTiers(): User[] {
  return usersDb().prepare("SELECT id, username, email, created_at, trial_ends_at, premium_until FROM users").all() as User[];
}

/** Ask the worker to pause, resume or close everything in the Hyperliquid bot (worker/bot.ts). */
export function requestBotAction(by: string, action: "bot_pause" | "bot_resume" | "bot_close_all"): number {
  return Number(usersDb().prepare("INSERT INTO admin_actions(action, by_user, at) VALUES(?, ?, ?)").run(action, by, Date.now()).lastInsertRowid);
}

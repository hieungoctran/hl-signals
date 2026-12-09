// Shared SQLite schema for the worker. The web app opens the same file (lib/db.ts).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const DB_PATH = resolve(process.env.HL_DB_PATH ?? "data/hl.db");

export function openDb(): DatabaseSync {
  mkdirSync(dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 30000;

    CREATE TABLE IF NOT EXISTS traders (
      address        TEXT PRIMARY KEY,
      display_name   TEXT,
      lb_account_value REAL,
      account_value  REAL,
      pnl_day REAL, pnl_week REAL, pnl_month REAL, pnl_all REAL,
      roi_day REAL, roi_week REAL, roi_month REAL, roi_all REAL,
      vlm_month REAL,
      score   REAL,
      rank    INTEGER,
      active  INTEGER DEFAULT 1,
      last_polled INTEGER,
      updated_at  INTEGER
    );

    CREATE TABLE IF NOT EXISTS positions (
      address  TEXT NOT NULL,
      coin     TEXT NOT NULL,
      szi      REAL NOT NULL,
      entry_px REAL,
      position_value REAL,
      upnl     REAL,
      roe      REAL,
      leverage REAL,
      lev_type TEXT,
      liq_px   REAL,
      margin_used REAL,
      opened_at  INTEGER,
      updated_at INTEGER,
      PRIMARY KEY (address, coin)
    );
    CREATE INDEX IF NOT EXISTS idx_positions_coin ON positions(coin);

    CREATE TABLE IF NOT EXISTS position_events (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      ts      INTEGER NOT NULL,
      address TEXT NOT NULL,
      coin    TEXT NOT NULL,
      kind    TEXT NOT NULL,   -- open | close | increase | decrease | flip
      old_szi REAL,
      new_szi REAL,
      px      REAL,
      ntl     REAL             -- notional of the change in USD
    );
    CREATE INDEX IF NOT EXISTS idx_events_ts ON position_events(ts);
    CREATE INDEX IF NOT EXISTS idx_events_coin ON position_events(coin, ts);
    CREATE INDEX IF NOT EXISTS idx_events_addr ON position_events(address, ts);

    CREATE TABLE IF NOT EXISTS prices (
      coin TEXT PRIMARY KEY,
      mark_px REAL, prev_day_px REAL, funding REAL, open_interest REAL, day_ntl_vlm REAL,
      updated_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS coin_snapshots (
      ts   INTEGER NOT NULL,
      coin TEXT NOT NULL,
      long_count INTEGER, short_count INTEGER,
      long_ntl REAL, short_ntl REAL,
      bias REAL,          -- score-weighted bias in [-1, 1]
      mark_px REAL,
      PRIMARY KEY (coin, ts)
    );

    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

    -- Wallets seen trading on the stock dex (from the live trade stream).
    CREATE TABLE IF NOT EXISTS stock_seen (
      address TEXT PRIMARY KEY,
      ntl     REAL NOT NULL,     -- traded notional (USD) since first seen
      trades  INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );

    -- Price history (15-min marks) used to score signals.
    CREATE TABLE IF NOT EXISTS price_hist (
      coin TEXT NOT NULL, ts INTEGER NOT NULL, px REAL NOT NULL,
      PRIMARY KEY (coin, ts)
    );

    -- Consensus signals. source = 'live' (recorded as they happen) or a backtest run id.
    CREATE TABLE IF NOT EXISTS signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      coin TEXT NOT NULL,
      side INTEGER NOT NULL,          -- 1 long, -1 short
      opened_at INTEGER NOT NULL,
      open_px REAL NOT NULL,
      open_bias REAL NOT NULL,
      open_traders INTEGER NOT NULL,
      open_agree INTEGER NOT NULL,
      peak_bias REAL NOT NULL,
      closed_at INTEGER,
      close_px REAL,
      close_reason TEXT,
      ret_1h REAL, ret_4h REAL, ret_24h REAL   -- filled once the horizon has passed
    );
    CREATE INDEX IF NOT EXISTS idx_signals_src ON signals(source, opened_at);
    CREATE INDEX IF NOT EXISTS idx_signals_open ON signals(source, closed_at);

    -- Backtest inputs: hourly position of each trader per coin, rebuilt from fills.
    CREATE TABLE IF NOT EXISTS bt_traders (
      address TEXT PRIMARY KEY,
      coverage_start INTEGER NOT NULL,  -- positions are known from here on
      fills_through INTEGER NOT NULL,   -- fills fetched up to here
      n_fills INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bt_pos (
      address TEXT NOT NULL, coin TEXT NOT NULL,
      hour INTEGER NOT NULL,            -- position at the END of this hour (ms, hour start)
      szi REAL NOT NULL,
      PRIMARY KEY (address, coin, hour)
    );
    CREATE TABLE IF NOT EXISTS bt_candles (
      coin TEXT NOT NULL, hour INTEGER NOT NULL, close REAL NOT NULL,
      PRIMARY KEY (coin, hour)
    );
    CREATE TABLE IF NOT EXISTS bt_runs (
      id TEXT PRIMARY KEY,              -- e.g. "bt:2026-12-09T10:00:enter50-min8"
      batch INTEGER NOT NULL,           -- runs made together share a batch timestamp
      market TEXT NOT NULL,
      enter REAL NOT NULL, exit REAL NOT NULL, min_traders INTEGER NOT NULL,
      window_start INTEGER NOT NULL, window_end INTEGER NOT NULL,
      n INTEGER NOT NULL,
      win_1h REAL, win_4h REAL, win_24h REAL,
      avg_1h REAL, avg_4h REAL, avg_24h REAL,
      n_24h INTEGER,
      base_up_24h REAL                  -- share of coin-hours where price rose over 24h (market drift)
    );
  `);

  // Columns added after the first release.
  addColumn(db, "positions", "opened_before", "INTEGER"); // open time unknown, but no later than this
  addColumn(db, "traders", "source", "TEXT DEFAULT 'leaderboard'"); // leaderboard | stocks
  addColumn(db, "traders", "stock_account_value", "REAL");
  addColumn(db, "traders", "last_polled_xyz", "INTEGER");
  addColumn(db, "bt_runs", "mode", "TEXT DEFAULT 'absolute'");
  return db;
}

function addColumn(db: DatabaseSync, table: string, column: string, type: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

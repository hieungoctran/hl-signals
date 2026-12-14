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

    -- "Defended dip" setups scored live in the background (not shown to users yet).
    CREATE TABLE IF NOT EXISTS setups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      params_id TEXT NOT NULL,          -- setupId(): which rule settings produced it
      coin TEXT NOT NULL, side INTEGER NOT NULL,
      state TEXT NOT NULL,              -- watching | entry | closed
      watch_at INTEGER NOT NULL, entry_at INTEGER,
      entry REAL, entry_lo REAL, entry_hi REAL, stop REAL, target REAL, rr REAL,
      crowd_entry REAL, crowd INTEGER, underwater REAL, adders INTEGER, cutters INTEGER,
      hi REAL, lo REAL,                 -- price range seen since entry
      closed_at INTEGER, exit_px REAL,
      outcome TEXT,                     -- hit_target | hit_stop | expired | closed_early | dropped: <reason>
      ret REAL, ret_1h REAL, ret_4h REAL, ret_24h REAL
    );
    CREATE INDEX IF NOT EXISTS idx_setups_open ON setups(state, params_id, coin);

    -- Raw fills of followed traders (backtest), so rules can be replayed without re-downloading.
    CREATE TABLE IF NOT EXISTS bt_fills (
      address TEXT NOT NULL, tid INTEGER NOT NULL,
      coin TEXT NOT NULL, time INTEGER NOT NULL,
      px REAL NOT NULL, sz REAL NOT NULL,
      side INTEGER NOT NULL,            -- +1 buy, -1 sell
      start REAL NOT NULL,              -- position before this fill
      PRIMARY KEY (address, tid)
    );
    CREATE INDEX IF NOT EXISTS idx_bt_fills_coin ON bt_fills(coin, time);

    -- "Defended dip" setup backtests: one row per setting, one row per simulated trade.
    CREATE TABLE IF NOT EXISTS bt_setup_runs (
      id TEXT PRIMARY KEY, batch INTEGER NOT NULL, market TEXT NOT NULL, params TEXT NOT NULL,
      window_start INTEGER NOT NULL, window_end INTEGER NOT NULL,
      n INTEGER NOT NULL, n_closed INTEGER NOT NULL,
      target_rate REAL, stop_rate REAL, win_rate REAL, avg_ret REAL, avg_rr REAL,
      win_24h REAL, avg_24h REAL, n_24h INTEGER,
      crowd_win_24h REAL, crowd_avg_24h REAL, crowd_n INTEGER,   -- baseline: follow the crowd at any hour
      base_up_24h REAL
    );
    CREATE TABLE IF NOT EXISTS bt_setup_trades (
      run_id TEXT NOT NULL, coin TEXT NOT NULL, side INTEGER NOT NULL,
      watch_at INTEGER NOT NULL, entry_at INTEGER NOT NULL,
      entry REAL NOT NULL, stop REAL NOT NULL, target REAL NOT NULL, rr REAL NOT NULL,
      crowd INTEGER, underwater REAL, adders INTEGER, cutters INTEGER,
      exit_at INTEGER, exit_px REAL, outcome TEXT, ret REAL, ret_24h REAL
    );
  `);

  // Columns added after the first release.
  addColumn(db, "positions", "opened_before", "INTEGER"); // open time unknown, but no later than this
  addColumn(db, "traders", "source", "TEXT DEFAULT 'leaderboard'"); // leaderboard | stocks
  addColumn(db, "traders", "stock_account_value", "REAL");
  addColumn(db, "traders", "last_polled_xyz", "INTEGER");
  addColumn(db, "bt_runs", "mode", "TEXT DEFAULT 'absolute'");
  addColumn(db, "setups", "be_at", "INTEGER"); // Alerts: when the trade was armed for a breakeven exit (held 8h+, under water)
  addColumn(db, "bt_candles", "high", "REAL");
  addColumn(db, "bt_candles", "low", "REAL");
  return db;
}

function addColumn(db: DatabaseSync, table: string, column: string, type: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

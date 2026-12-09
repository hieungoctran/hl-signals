import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const DB_PATH = resolve(process.env.HL_DB_PATH ?? "data/hl.db");

let db: DatabaseSync | null = null;

/** The worker owns the schema; the web app only reads. Returns null until the worker has run. */
export function getDb(): DatabaseSync | null {
  if (db) return db;
  if (!existsSync(DB_PATH)) return null;
  db = new DatabaseSync(DB_PATH, { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}

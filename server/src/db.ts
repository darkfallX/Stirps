// SQLite via Node's built-in `node:sqlite` (no native addon).
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS http_cache (
  cache_key  TEXT PRIMARY KEY,
  body_json  TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sniper_pools (
  pool_address            TEXT PRIMARY KEY,
  base_token_address      TEXT,
  name                    TEXT,
  symbol                  TEXT,
  dex_id                  TEXT,
  pool_created_at         INTEGER,
  graduated               INTEGER,
  graduation_completed_at INTEGER,
  initial_price_usd       REAL,
  current_price_usd       REAL,
  price_change_24h_pct    REAL,
  reserve_usd             REAL,
  volume_24h_usd          REAL,
  holders_count           INTEGER,
  first_60s_buys          INTEGER,
  first_60s_unique_buyers INTEGER,
  first_60s_volume_usd    REAL,
  top1_share_pct          REAL,
  top3_share_pct          REAL,
  top5_share_pct          REAL,
  top10_share_pct         REAL,
  reached_first_trade     INTEGER,
  top_buyers_json         TEXT,
  analyzed_at             INTEGER,
  price_updated_at        INTEGER,
  -- 'launch' = the pool the coin launched in (analysed);
  -- 'migration' = a launchpad graduate's destination pool (its first trades are
  -- the migration, not a launch, so no first-60s numbers are computed).
  pool_kind               TEXT NOT NULL DEFAULT 'launch',
  first_block               INTEGER,
  first_block_buys          INTEGER,
  first_block_unique_buyers INTEGER,
  first_block_volume_usd    REAL,
  first_block_share_pct     REAL,
  first_2s_buys             INTEGER,
  first_2s_unique_buyers    INTEGER,
  first_2s_volume_usd       REAL,
  first_2s_share_pct        REAL
);
CREATE INDEX IF NOT EXISTS sniper_pools_analyzed ON sniper_pools(analyzed_at);

CREATE TABLE IF NOT EXISTS auth_challenges (
  nonce      TEXT PRIMARY KEY,
  wallet     TEXT NOT NULL,
  message    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS judge_codes (
  code_hash TEXT PRIMARY KEY,
  label     TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  max_uses  INTEGER NOT NULL,
  uses      INTEGER NOT NULL DEFAULT 0,
  revoked   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS judge_rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  token         TEXT PRIMARY KEY,
  platform      TEXT NOT NULL,
  wallet        TEXT,
  launches_json TEXT NOT NULL,
  updated_at    INTEGER NOT NULL
);
`;

/** Columns added after the first schema; added to older dev databases in place. */
const SNIPER_MIGRATIONS: Array<[string, string]> = [
  ['pool_kind', "TEXT NOT NULL DEFAULT 'launch'"],
  ['first_block', 'INTEGER'],
  ['first_block_buys', 'INTEGER'],
  ['first_block_unique_buyers', 'INTEGER'],
  ['first_block_volume_usd', 'REAL'],
  ['first_block_share_pct', 'REAL'],
  ['first_2s_buys', 'INTEGER'],
  ['first_2s_unique_buyers', 'INTEGER'],
  ['first_2s_volume_usd', 'REAL'],
  ['first_2s_share_pct', 'REAL'],
];

/** Idempotent: adds any missing sniper_pools column. Safe to run on every start. */
export function migrate(db: Db): string[] {
  const have = new Set((db.prepare('PRAGMA table_info(sniper_pools)').all() as Array<{ name: string }>).map((c) => c.name));
  const added: string[] = [];
  for (const [name, type] of SNIPER_MIGRATIONS) {
    if (!have.has(name)) {
      db.exec('ALTER TABLE sniper_pools ADD COLUMN ' + name + ' ' + type);
      added.push(name);
    }
  }
  return added;
}

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Fixed-window counter shared by judge and pass rate limits. Returns true if allowed. */
export function hitRateLimit(db: Db, key: string, limit: number, windowMs: number, now: number): boolean {
  const row = db
    .prepare(
      `INSERT INTO judge_rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN judge_rate_limits.window_start + ? <= excluded.window_start THEN 1 ELSE judge_rate_limits.count + 1 END,
         window_start = CASE WHEN judge_rate_limits.window_start + ? <= excluded.window_start THEN excluded.window_start ELSE judge_rate_limits.window_start END
       RETURNING count`,
    )
    .get(key, now, windowMs, windowMs) as { count: number } | undefined;
  return (row?.count ?? Infinity) <= limit;
}

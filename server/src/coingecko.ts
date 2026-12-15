// CoinGecko Pro client: SQLite cache with TTL, in-flight de-duplication,
// a sliding-window rate limit, and stale-on-error fallback.
//
// The API key lives only inside `makeCoinGecko`'s closure. Errors are built
// from the HTTP status and the request path, never from headers, and are
// scrubbed with `redact` before they can leave.
import type { Db } from './db.ts';
import { redact } from './env.ts';

export const ATTRIBUTION = 'Data by CoinGecko API';

export class CoinGeckoError extends Error {
  readonly status: number;
  readonly path: string;
  constructor(status: number, path: string, message: string) {
    super(message);
    this.name = 'CoinGeckoError';
    this.status = status;
    this.path = path;
  }
}

export interface CgResult<T> {
  data: T;
  fetchedAt: number;
  cached: boolean;
  /** True when CoinGecko failed and an expired cached copy was served instead. */
  stale: boolean;
}

export interface CoinGecko {
  get<T = unknown>(path: string, ttlMs: number, opts?: { allow404?: boolean }): Promise<CgResult<T | null>>;
  readonly configured: boolean;
  /** Real network calls made (for tests and health). */
  readonly stats: { calls: number; cacheHits: number; deduped: number };
}

export interface CoinGeckoOptions {
  db: Db;
  config: { base: string; header: string; key: string } | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Max real calls per rolling minute (plan allows 500; keep headroom). */
  perMinute?: number;
  /** Injectable wait used by the rate limiter (tests pass a fast one). */
  sleep?: (ms: number) => Promise<void>;
}

export function makeCoinGecko(opts: CoinGeckoOptions): CoinGecko {
  const { db, config } = opts;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const perMinute = opts.perMinute ?? 300;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const secret = config?.key;
  const inflight = new Map<string, Promise<CgResult<unknown>>>();
  const recent: number[] = [];
  const stats = { calls: 0, cacheHits: 0, deduped: 0 };

  const readCache = db.prepare('SELECT body_json, fetched_at, expires_at FROM http_cache WHERE cache_key = ?');
  const writeCache = db.prepare(
    `INSERT INTO http_cache (cache_key, body_json, fetched_at, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET body_json = excluded.body_json, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at`,
  );

  async function slot(): Promise<void> {
    for (;;) {
      const t = now();
      while (recent.length && (recent[0] as number) <= t - 60_000) recent.shift();
      if (recent.length < perMinute) {
        recent.push(t);
        return;
      }
      await sleep(Math.max(50, (recent[0] as number) + 60_000 - t));
    }
  }

  async function fetchFresh(path: string, ttlMs: number, allow404: boolean): Promise<CgResult<unknown>> {
    if (!config) throw new CoinGeckoError(503, path, 'CoinGecko is not configured on this server');
    await slot();
    stats.calls++;
    let res: Response;
    try {
      res = await fetchImpl(config.base + path, { headers: { [config.header]: config.key, accept: 'application/json' } });
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'network error';
      throw new CoinGeckoError(502, path, redact(`CoinGecko request failed for ${path}: ${reason}`, [secret]));
    }
    const t = now();
    if (res.status === 404 && allow404) {
      writeCache.run(path, 'null', t, t + ttlMs);
      return { data: null, fetchedAt: t, cached: false, stale: false };
    }
    if (!res.ok) {
      throw new CoinGeckoError(res.status, path, redact(`CoinGecko returned HTTP ${res.status} for ${path}`, [secret]));
    }
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new CoinGeckoError(502, path, `CoinGecko returned invalid JSON for ${path}`);
    }
    writeCache.run(path, text, t, t + ttlMs);
    return { data, fetchedAt: t, cached: false, stale: false };
  }

  async function get<T>(path: string, ttlMs: number, o: { allow404?: boolean } = {}): Promise<CgResult<T | null>> {
    const row = readCache.get(path) as { body_json: string; fetched_at: number; expires_at: number } | undefined;
    if (row && row.expires_at > now()) {
      stats.cacheHits++;
      return { data: JSON.parse(row.body_json) as T, fetchedAt: row.fetched_at, cached: true, stale: false };
    }
    const existing = inflight.get(path);
    if (existing) {
      stats.deduped++;
      return existing as Promise<CgResult<T | null>>;
    }
    const p = fetchFresh(path, ttlMs, o.allow404 ?? false)
      .catch((err: unknown) => {
        // Serve the expired copy rather than nothing, and say so.
        if (row) return { data: JSON.parse(row.body_json) as unknown, fetchedAt: row.fetched_at, cached: true, stale: true };
        throw err;
      })
      .finally(() => inflight.delete(path));
    inflight.set(path, p);
    return p as Promise<CgResult<T | null>>;
  }

  return { get, configured: config !== null, stats };
}

// ------------------------------------------------------------------ field helpers

/** Number or honest null. Never invents a value. */
export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Shape of a GeckoTerminal pool row, normalised for the app. */
export function normalisePool(p: unknown) {
  const a = obj(obj(p).attributes);
  const rel = obj(obj(p).relationships);
  const id = (r: unknown) => str(obj(obj(r).data).id);
  return {
    address: str(a.address),
    name: str(a.name),
    dex: id(rel.dex),
    baseToken: id(rel.base_token)?.replace(/^solana_/, '') ?? null,
    quoteToken: id(rel.quote_token)?.replace(/^solana_/, '') ?? null,
    createdAt: str(a.pool_created_at),
    priceUsd: num(a.base_token_price_usd),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    liquidityUsd: num(a.reserve_in_usd),
    volume24hUsd: num(obj(a.volume_usd).h24),
    priceChange24hPct: num(obj(a.price_change_percentage).h24),
    buys24h: num(obj(obj(a.transactions).h24).buys),
    sells24h: num(obj(obj(a.transactions).h24).sells),
  };
}
